/**
 * The figures behind Admin → Overview that have their own tests (tests/integration/admin-insights.test.ts):
 * the funnel, monthly recurring revenue, searches (top, without results, filters used, saved) and email clicks.
 * Server only.
 */
import { countryBySlug } from "@/config/countries";
import { regionBySlug } from "@/config/regions";
import { sql } from "@/lib/db";
import { planPriceNumber } from "@/lib/early-access-copy";
import { gradeShortName } from "@/lib/filter-labels";
import { categoryName } from "@/lib/site";
import type { Range } from "./period";

// ── "From an ad": one definition ──
const PAID_MEDIUMS = sql`('cpc', 'ppc', 'paid', 'paid_social', 'paidsocial')`;

/**
 * A stored campaign object (a page view's props->'campaign', a subscriber's first touch, or the campaign kept on a
 * sign-up or trial event) that shows an ad: an ad click ID (Meta's or Microsoft's) or a paid campaign tag.
 * A function, not a value: a fragment built when the module loads would need the database at build time.
 */
export const adTagged = (col: string) => sql`coalesce(${sql.unsafe(col)} ? 'fbclid' or ${sql.unsafe(col)} ? 'msclkid'
  or lower(${sql.unsafe(col)}->>'utm_medium') in ${PAID_MEDIUMS}, false)`;

/**
 * A page view brought by an ad, the one test every "from ads" visitor count in the admin uses: an ad click ID or a
 * paid campaign tag (adTagged), or a visit that came from Facebook or Instagram (where the only links to the site
 * are the ads; a shared post would count as an ad too). Sign-ups and trials store no referring site, so for those
 * only adTagged can be asked; the page says so where the two meet.
 */
export const adVisit = () => sql`(${adTagged("props->'campaign'")} or coalesce(referrer ~* '(^|[.])(facebook|instagram)[.]com$', false))`;

// ── Funnel ──
/** What happened inside the chosen period. */
export type FunnelPeriod = {
  /** Visitors counted once per day (the visitor code changes daily), so a person who came on three days counts three times. */
  visits: number;
  signups: number;
  confirmed: number;
  trials: number;
  /** Plans whose first payment fell in the period (the end of the free trial) and that were paid. */
  paying: number;
  /** Plans that ended in the period; `canceledPaid` of them had paid at least once, the rest ended during the trial. */
  canceled: number;
  canceledPaid: number;
  premiumClicks: number;
};
/** How things stand at this moment, whatever period is chosen. */
export type FunnelNow = {
  subscribers: number;
  pending: number;
  trialing: number;
  trialingMonth: number;
  trialingQuarter: number;
  paying: number;
  payingMonth: number;
  payingQuarter: number;
  /** Payment failed (past due) or paused. */
  overdue: number;
  gifted: number;
  /** Trials and paid plans already set to end at the end of their period. */
  ending: number;
};
export type Funnel = {
  period: FunnelPeriod;
  now: FunnelNow;
  /** Of all free trials that have finished so far, how many turned into a paid plan. */
  trialOutcome: { finished: number; paid: number };
  /** Paid plans that ended in the last 30 days, out of those paying at any time in them (paying now + ended). */
  churn30: { lost: number; base: number };
};

/** A plan that ended after at least one payment: no trial, or it ended over an hour after the trial did. */
const ENDED_PAID = sql`(billing_status = 'canceled' and not plan_gift and canceled_at is not null
  and (trial_ends_at is null or canceled_at > trial_ends_at + interval '1 hour'))`;
/** When the first payment was due: the end of the free trial, or the plan's start when it had none. */
const PAID_FROM = sql`coalesce(trial_ends_at, plan_started_at, created_at)`;
/**
 * A plan that has been paid for at least once: running (active or paused) past its first payment date, or ended after
 * paying. A plan whose payment is overdue isn't counted: when that happens right at the end of the trial, nothing was paid.
 */
const HAS_PAID = sql`(not plan_gift and ((billing_status in ('active', 'paused') and ${PAID_FROM} < now()) or ${ENDED_PAID}))`;

export async function funnelFigures(range: Range): Promise<Funnel> {
  const [[e], [s]] = await Promise.all([
    sql<{ visits: number; signups: number; confirmed: number; trials: number; canceled: number; premium_clicks: number }[]>`
      select count(distinct visitor) filter (where type = 'pageview')::int as visits,
             count(*) filter (where type = 'alert_signup')::int as signups,
             count(*) filter (where type = 'alert_confirmed')::int as confirmed,
             count(*) filter (where type = 'trial_started')::int as trials,
             count(*) filter (where type = 'subscription_canceled')::int as canceled,
             count(*) filter (where type = 'premium_cta_click')::int as premium_clicks
      from events where ${range("created_at")}`,
    sql<{
      subscribers: number; pending: number; trialing: number; trialing_month: number; trialing_quarter: number; paying: number; paying_month: number;
      paying_quarter: number; overdue: number; gifted: number; ending: number; became_paying: number; ended: number; ended_paid: number;
      trials_finished: number; trials_paid: number; lost30: number;
    }[]>`
      select count(*) filter (where status = 'confirmed' and wants_alerts)::int as subscribers,
             count(*) filter (where status = 'pending')::int as pending,
             count(*) filter (where billing_status = 'trialing')::int as trialing,
             count(*) filter (where billing_status = 'trialing' and plan_interval = 'month')::int as trialing_month,
             count(*) filter (where billing_status = 'trialing' and plan_interval = 'quarter')::int as trialing_quarter,
             count(*) filter (where billing_status = 'active' and not plan_gift)::int as paying,
             count(*) filter (where billing_status = 'active' and not plan_gift and plan_interval = 'month')::int as paying_month,
             count(*) filter (where billing_status = 'active' and not plan_gift and plan_interval = 'quarter')::int as paying_quarter,
             count(*) filter (where billing_status in ('past_due', 'paused'))::int as overdue,
             count(*) filter (where billing_status = 'active' and plan_gift)::int as gifted,
             count(*) filter (where billing_status in ('trialing', 'active') and not plan_gift and cancel_at is not null)::int as ending,
             count(*) filter (where ${HAS_PAID} and ${range(`coalesce(trial_ends_at, plan_started_at, created_at)`)})::int as became_paying,
             count(*) filter (where billing_status = 'canceled' and not plan_gift and ${range("canceled_at")})::int as ended,
             count(*) filter (where ${ENDED_PAID} and ${range("canceled_at")})::int as ended_paid,
             count(*) filter (where not plan_gift and trial_ends_at is not null and (trial_ends_at < now() or billing_status = 'canceled'))::int as trials_finished,
             count(*) filter (where trial_ends_at is not null and ${HAS_PAID})::int as trials_paid,
             count(*) filter (where ${ENDED_PAID} and canceled_at >= now() - interval '30 days')::int as lost30
      from subscribers`,
  ]);
  return {
    period: {
      visits: e.visits, signups: e.signups, confirmed: e.confirmed, trials: e.trials, paying: s.became_paying,
      // The events keep a cancellation after its subscriber deleted their account; the rows say whether it had paid.
      canceled: Math.max(e.canceled, s.ended), canceledPaid: s.ended_paid, premiumClicks: e.premium_clicks,
    },
    now: {
      subscribers: s.subscribers, pending: s.pending, trialing: s.trialing, trialingMonth: s.trialing_month, trialingQuarter: s.trialing_quarter,
      paying: s.paying, payingMonth: s.paying_month, payingQuarter: s.paying_quarter, overdue: s.overdue, gifted: s.gifted, ending: s.ending,
    },
    trialOutcome: { finished: s.trials_finished, paid: s.trials_paid },
    churn30: { lost: s.lost30, base: s.paying + s.lost30 },
  };
}

/** The currency the plans are priced in (site.config.ts: "$9.99"). */
export const PLAN_CURRENCY = "USD";

/**
 * Monthly recurring revenue from plans being paid for now: each monthly plan at the monthly price, each 3-month plan
 * at a third of its price. Before Paddle's fees and taxes. `ifTrialsConvert`: what today's free trials would add.
 */
export function monthlyRevenue(now: Pick<FunnelNow, "payingMonth" | "payingQuarter" | "trialingMonth" | "trialingQuarter">): { mrr: number; ifTrialsConvert: number; currency: string } {
  const month = planPriceNumber("month");
  const quarter = planPriceNumber("quarter") / 3;
  const round = (x: number) => Math.round(x * 100) / 100;
  return {
    mrr: round(now.payingMonth * month + now.payingQuarter * quarter),
    ifTrialsConvert: round(now.trialingMonth * month + now.trialingQuarter * quarter),
    currency: PLAN_CURRENCY,
  };
}

/** "US$23.31" (the admin's money figures always name their currency). */
export function money(amount: number, currency = PLAN_CURRENCY): string {
  return currency === "USD" ? `US$${amount.toFixed(2)}` : `${amount.toFixed(2)} ${currency}`;
}

/** "12.5%" of a step, or "—" when there is nothing to divide by. */
export function share(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 1000) / 10}%` : "—";
}

// ── Searches ──
/**
 * The filters of a recorded search, without its keywords and result count. On the live site the visitor's own country
 * code (two capital letters, from the host) is stored under the same name as the search's country filter and replaces
 * it, so a two-letter code is never read as a filter; a filter is a country's slug ("kenya").
 */
const SEARCH_FILTERS = sql`jsonb_strip_nulls((case when props->>'country' ~ '^[A-Z]{2}$' then props - 'country'::text else props end) - 'q'::text - 'results'::text - 'match'::text)`;

const FILTER_NAMES: Record<string, string> = {
  org: "Organization", xorg: "Not at", country: "Country", region: "Region", grade: "Grade", category: "Category", type: "Contract",
  orgtype: "Employer type", lang: "Language", exp: "Experience", edu: "Education", posted: "Posted within", closing: "Closing within",
};
const FLAG_NAMES: Record<string, string> = {
  remote: "Remote only", intitle: "Keywords in titles only", hidelocal: "No local-only posts", hideintern: "No internships",
  hideconsult: "No consultancies", hidevol: "No volunteer posts", hidesecond: "No secondments",
};

/** One filter value in plain words: a country's or region's name, a grade as shown on the site, an organization's name when known. */
export function filterValueName(kind: string, value: string, orgNames: Map<string, string> = new Map()): string {
  if (kind === "org" || kind === "xorg") return orgNames.get(value) ?? value;
  if (kind === "country") return countryBySlug(value)?.name ?? value;
  if (kind === "region") return regionBySlug(value)?.name ?? value;
  if (kind === "grade") return gradeShortName(value);
  if (kind === "category") return categoryName(value);
  if (kind === "posted" || kind === "closing") return `${value} days`;
  return value;
}

/** A recorded search's filters in plain words: ["Organization: UNICEF, WHO", "Country: Kenya", "Remote only"]. */
export function describeSearchFilters(filters: Record<string, unknown> | null, orgNames: Map<string, string> = new Map()): string[] {
  const out: string[] = [];
  const set = (k: string) => { const v = filters?.[k]; return v !== null && v !== undefined && v !== "" && v !== false && v !== "false"; };
  // Always in the same order (the database returns the fields in its own), the on/off filters last.
  for (const k of Object.keys(FILTER_NAMES)) {
    if (!set(k)) continue;
    const values = String(filters![k]).split(",").map((v) => v.trim()).filter(Boolean);
    if (values.length) out.push(`${FILTER_NAMES[k]}: ${values.map((v) => filterValueName(k, v, orgNames)).join(", ")}`);
  }
  for (const k of Object.keys(FLAG_NAMES)) if (set(k)) out.push(FLAG_NAMES[k]);
  return out;
}

async function organizationNames(slugs: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(slugs.filter((s) => /^[a-z0-9-]{1,80}$/.test(s)))];
  if (!wanted.length) return new Map();
  const rows = await sql<{ slug: string; name: string }[]>`select slug, name from organizations where slug = any(${wanted})`;
  return new Map(rows.map((r) => [r.slug, r.name]));
}

const orgSlugsIn = (filters: Record<string, unknown> | null) => [filters?.org, filters?.xorg].flatMap((v) => (typeof v === "string" ? v.split(",") : []));

export type ZeroResultSearch = { q: string; filters: string[]; n: number; lastAt: Date };

/** Searches that found nothing, the most repeated first: what visitors looked for and the site didn't have. */
export async function zeroResultSearches(range: Range, limit = 15): Promise<ZeroResultSearch[]> {
  const rows = await sql<{ q: string; filters: Record<string, unknown> | null; n: number; last_at: Date }[]>`
    select lower(btrim(coalesce(props->>'q', ''))) as q, ${SEARCH_FILTERS} as filters, count(*)::int as n, max(created_at) as last_at
    from events
    where type = 'search' and props->>'results' = '0' and ${range("created_at")}
    group by 1, 2 order by n desc, last_at desc limit ${limit}`;
  const names = await organizationNames(rows.flatMap((r) => orgSlugsIn(r.filters)));
  return rows.map((r) => ({ q: r.q, filters: describeSearchFilters(r.filters, names), n: r.n, lastAt: r.last_at }));
}

export type KeywordSearch = { q: string; n: number; empty: number };
export type FilterUse = { kind: string; label: string; value: string; n: number };

/** The most searched keywords (with how many of those searches found nothing) and the most used organization, country, region and grade filters. */
export async function searchInsights(range: Range): Promise<{ keywords: KeywordSearch[]; filters: FilterUse[] }> {
  const [keywords, used] = await Promise.all([
    sql<KeywordSearch[]>`
      select lower(btrim(props->>'q')) as q, count(*)::int as n, count(*) filter (where props->>'results' = '0')::int as empty
      from events
      where type = 'search' and nullif(btrim(props->>'q'), '') is not null and ${range("created_at")}
      group by 1 order by n desc, 1 limit 10`,
    sql<{ kind: string; value: string; n: number }[]>`
      select f.kind, v.value, count(*)::int as n
      from events e
      cross join lateral (values
        ('org', e.props->>'org'),
        ('country', case when e.props->>'country' ~ '^[A-Z]{2}$' then null else e.props->>'country' end),
        ('region', e.props->>'region'),
        ('grade', e.props->>'grade')) f(kind, raw)
      cross join lateral unnest(string_to_array(f.raw, ',')) v(value)
      where e.type = 'search' and ${range("e.created_at")} and f.raw is not null and v.value <> ''
      group by 1, 2 order by n desc, 1, 2 limit 12`,
  ]);
  const names = await organizationNames(used.filter((u) => u.kind === "org").map((u) => u.value));
  return { keywords, filters: used.map((u) => ({ kind: u.kind, label: FILTER_NAMES[u.kind] ?? u.kind, value: filterValueName(u.kind, u.value, names), n: u.n })) };
}

export type SavedSearchSummary = {
  /** Saved searches of confirmed subscribers, and how many subscribers have at least one. */
  total: number;
  subscribers: number;
  /** The most saved whole searches, in plain words. */
  top: { text: string; n: number }[];
  /** The keywords, organizations, places, categories and grades that appear in the most saved searches. */
  parts: { label: string; value: string; n: number }[];
};

const SAVED_PARTS = ["q", "org", "country", "region", "category", "grade"] as const;

/**
 * What subscribers asked to be told about: their saved searches summed up, never the raw query strings.
 * `describe` turns one saved search into plain words (describeSearch in src/lib/saved-searches.ts).
 */
export async function savedSearchSummary(describe: (search: string) => Promise<string | null>, top = 8): Promise<SavedSearchSummary> {
  const rows = await sql<{ search: string; n: number }[]>`
    select ss.search, count(distinct ss.subscriber_id)::int as n
    from saved_searches ss join subscribers s on s.id = ss.subscriber_id
    where s.status = 'confirmed'
    group by 1 order by n desc, 1 limit 500`;
  const [{ subscribers }] = await sql<{ subscribers: number }[]>`
    select count(distinct ss.subscriber_id)::int as subscribers
    from saved_searches ss join subscribers s on s.id = ss.subscriber_id where s.status = 'confirmed'`;
  const tally = new Map<string, { kind: string; value: string; n: number }>();
  for (const r of rows) {
    const p = new URLSearchParams(r.search);
    for (const kind of SAVED_PARTS) {
      const values = kind === "q" ? p.getAll("q").map((v) => v.trim().toLowerCase()) : p.getAll(kind).flatMap((v) => v.split(","));
      for (const value of new Set(values.filter(Boolean))) {
        const key = `${kind}|${value}`;
        const t = tally.get(key) ?? { kind, value, n: 0 };
        t.n += r.n;
        tally.set(key, t);
      }
    }
  }
  const parts = [...tally.values()].sort((a, b) => b.n - a.n || a.value.localeCompare(b.value)).slice(0, 12);
  const names = await organizationNames(parts.filter((p) => p.kind === "org").map((p) => p.value));
  const described: { text: string; n: number }[] = [];
  for (const r of rows.slice(0, top)) described.push({ text: (r.search ? await describe(r.search).catch(() => null) : null) ?? "Every new vacancy", n: r.n });
  return {
    total: rows.reduce((n, r) => n + r.n, 0),
    subscribers,
    top: described,
    parts: parts.map((p) => ({ label: p.kind === "q" ? "Keyword" : FILTER_NAMES[p.kind] ?? p.kind, value: p.kind === "q" ? `“${p.value}”` : filterValueName(p.kind, p.value, names), n: p.n })),
  };
}

// ── Email clicks ──
export const EMAIL_KINDS = [
  { key: "alert", label: "Daily alert (Premium)" },
  { key: "digest", label: "Free weekly email" },
  { key: "closing", label: "Closing reminder" },
  { key: "unknown", label: "Email type not recorded" },
] as const;
export type EmailClicks = { key: string; label: string; toEmployer: number; toPage: number };

/**
 * Clicks on vacancy links in our emails, by the kind of email: straight to the employer's vacancy (counted as apply
 * clicks) or, where only the vacancy's page here could be shown, to that page. Kinds without clicks are listed with zeros.
 */
export async function emailClicks(range: Range): Promise<EmailClicks[]> {
  const rows = await sql<{ email: string; to_employer: number; to_page: number }[]>`
    select case when props->>'email' in ('alert', 'digest', 'closing') then props->>'email' else 'unknown' end as email,
           count(*) filter (where type = 'apply_click')::int as to_employer,
           count(*) filter (where type = 'job_view')::int as to_page
    from events
    where type in ('apply_click', 'job_view') and props->>'via' = 'email' and ${range("created_at")}
    group by 1`;
  return EMAIL_KINDS.map((k) => {
    const r = rows.find((x) => x.email === k.key);
    return { key: k.key, label: k.label, toEmployer: r?.to_employer ?? 0, toPage: r?.to_page ?? 0 };
  }).filter((k) => k.key !== "unknown" || k.toEmployer + k.toPage > 0);
}
