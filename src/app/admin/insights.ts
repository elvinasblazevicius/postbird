/**
 * The figures behind Admin → Overview that have their own tests (tests/integration/admin-insights.test.ts):
 * the funnel, monthly recurring revenue, searches (top, without results, filters used, saved) and email clicks.
 * Server only.
 */
import { countryByCode, countryBySlug } from "@/config/countries";
import { ORG_TYPES, regionBySlug } from "@/config/regions";
import { sql } from "@/lib/db";
import { planPriceNumber } from "@/lib/early-access-copy";
import { gradeShortName, placeValueName } from "@/lib/filter-labels";
import { categoryName } from "@/lib/site";
import type { Period, Range } from "./period";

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
/**
 * What happened inside the chosen period. Everything here is counted from `events`, which are kept. Subscriber rows
 * are deleted 30 days after a plan ends, so nothing that looks back further is counted from them: a figure that
 * loses its unpaid trials month by month would creep towards 100% without saying so.
 */
export type FunnelPeriod = {
  /** Visitors counted once per day (the visitor code changes daily), so a person who came on three days counts three times. */
  visits: number;
  signups: number;
  confirmed: number;
  trials: number;
  premiumClicks: number;
  /** First payments in the period (the `first_payment` event; src/lib/billing/payment-events.ts). */
  paying: number;
  /**
   * False while part of the period lies before first payments were recorded: for that part only plans that are
   * still being paid for could be counted (`payingStillRunning` of `paying`), and the page says so.
   */
  payingComplete: boolean;
  payingStillRunning: number;
  /** Plans that ended in the period, and whether they had been paid for; `endedUnknown` ended before that was recorded. */
  ended: number;
  endedPaid: number;
  endedUnpaid: number;
  endedUnknown: number;
};
/** How things stand at this moment, whatever period is chosen. */
export type FunnelNow = {
  subscribers: number;
  pending: number;
  /** Addresses that unsubscribed and are still kept (they are deleted 30 days later). */
  unsubscribed: number;
  trialing: number;
  trialingMonth: number;
  trialingQuarter: number;
  paying: number;
  /** Monthly plans, including `payingUnknown` paying plans whose interval isn't known (counted as monthly). */
  payingMonth: number;
  payingQuarter: number;
  payingUnknown: number;
  /** Payment failed (past due) or paused. */
  overdue: number;
  gifted: number;
  /** Trials and paid plans already set to end at the end of their period. */
  ending: number;
  /** Every plan that has ended since records began (trials included), from the kept events. */
  endedAllTime: number;
};
/**
 * Of the free trials that have finished, how many were paid for.
 *  - "payments": every trial since `since`, from the kept events: `paid` first payments against `unpaid` plans that
 *    ended without one. Used once those events have been recorded for 30 days.
 *  - "last30": until then, only trials that ended in the last 30 days (their rows still exist): `paid` of them are
 *    paying now. Never a longer look back at rows, which would silently lose the unpaid ones.
 */
export type TrialOutcome = { basis: "payments" | "last30"; paid: number; finished: number; since: Date | null };
export type Funnel = {
  period: FunnelPeriod;
  now: FunnelNow;
  trialOutcome: TrialOutcome;
  /**
   * Paid plans that ended in the last 30 days (`lost`), out of the paid plans there were in that time (`base`):
   * paying now, payment overdue or paused, or ended. `complete` is false until 30 days of records exist.
   */
  churn30: { lost: number; base: number; complete: boolean };
  /** When first payments and "paid or not" began to be recorded (null: not yet). */
  recordedFrom: Date | null;
};

/** When the first payment was due: the end of the free trial, or the plan's start when it had none. */
const PAID_FROM = "coalesce(trial_ends_at, plan_started_at, created_at)";

export async function funnelFigures(period: Pick<Period, "range" | "from">): Promise<Funnel> {
  const range = period.range;
  // When the payment events began: before it, a cancellation doesn't say whether the plan had been paid for.
  const [{ recorded_from, complete30, covers_period }] = await sql<{ recorded_from: Date | null; complete30: boolean; covers_period: boolean }[]>`
    select r.at as recorded_from, coalesce(r.at <= now() - interval '30 days', false) as complete30, coalesce(r.at <= ${period.from}, false) as covers_period
    from (select min(created_at) as at from events
          where type = 'first_payment' or (type = 'subscription_canceled' and props ? 'paid')) r`;
  const before = sql`coalesce(${recorded_from}::timestamptz, now())`;
  const [[e], [s]] = await Promise.all([
    sql<{
      visits: number; signups: number; confirmed: number; trials: number; premium_clicks: number; first_payments: number;
      ended: number; ended_paid: number; ended_unpaid: number; all_first_payments: number; all_unpaid: number; all_ended: number; lost30: number;
    }[]>`
      select count(distinct visitor) filter (where type = 'pageview' and ${range("created_at")})::int as visits,
             count(*) filter (where type = 'alert_signup' and ${range("created_at")})::int as signups,
             count(*) filter (where type = 'alert_confirmed' and ${range("created_at")})::int as confirmed,
             count(*) filter (where type = 'trial_started' and ${range("created_at")})::int as trials,
             count(*) filter (where type = 'premium_cta_click' and ${range("created_at")})::int as premium_clicks,
             count(*) filter (where type = 'first_payment' and ${range("created_at")})::int as first_payments,
             count(*) filter (where type = 'subscription_canceled' and ${range("created_at")})::int as ended,
             count(*) filter (where type = 'subscription_canceled' and props->>'paid' = 'true' and ${range("created_at")})::int as ended_paid,
             count(*) filter (where type = 'subscription_canceled' and props->>'paid' = 'false' and ${range("created_at")})::int as ended_unpaid,
             count(*) filter (where type = 'first_payment')::int as all_first_payments,
             count(*) filter (where type = 'subscription_canceled' and props->>'paid' = 'false')::int as all_unpaid,
             count(*) filter (where type = 'subscription_canceled')::int as all_ended,
             count(*) filter (where type = 'subscription_canceled' and props->>'paid' = 'true' and created_at >= now() - interval '30 days')::int as lost30
      from events
      where type in ('first_payment', 'subscription_canceled')
         or (type in ('pageview', 'alert_signup', 'alert_confirmed', 'trial_started', 'premium_cta_click') and ${range("created_at")})`,
    sql<{
      subscribers: number; pending: number; unsubscribed: number; trialing: number; trialing_month: number; trialing_quarter: number; paying: number;
      paying_quarter: number; paying_unknown: number; overdue: number; gifted: number; ending: number; still_running: number; trials30: number; trials30_paying: number;
    }[]>`
      select count(*) filter (where status = 'confirmed' and wants_alerts)::int as subscribers,
             count(*) filter (where status = 'pending')::int as pending,
             count(*) filter (where status = 'unsubscribed')::int as unsubscribed,
             count(*) filter (where billing_status = 'trialing')::int as trialing,
             count(*) filter (where billing_status = 'trialing' and plan_interval is distinct from 'quarter')::int as trialing_month,
             count(*) filter (where billing_status = 'trialing' and plan_interval = 'quarter')::int as trialing_quarter,
             count(*) filter (where billing_status = 'active' and not plan_gift)::int as paying,
             count(*) filter (where billing_status = 'active' and not plan_gift and plan_interval = 'quarter')::int as paying_quarter,
             count(*) filter (where billing_status = 'active' and not plan_gift and plan_interval is null)::int as paying_unknown,
             count(*) filter (where billing_status in ('past_due', 'paused'))::int as overdue,
             count(*) filter (where billing_status = 'active' and plan_gift)::int as gifted,
             count(*) filter (where billing_status in ('trialing', 'active') and not plan_gift and cancel_at is not null)::int as ending,
             -- First payments from before they were recorded, of plans still being paid for: all that can be known of that time.
             count(*) filter (where billing_status = 'active' and not plan_gift and ${range(PAID_FROM)} and ${sql.unsafe(PAID_FROM)} < ${before})::int as still_running,
             -- Trials that ended in the last 30 days (reached their end, or were canceled before it), and those paying now.
             count(*) filter (where not plan_gift and trial_ends_at is not null
                              and least(trial_ends_at, coalesce(canceled_at, trial_ends_at)) >= now() - interval '30 days'
                              and least(trial_ends_at, coalesce(canceled_at, trial_ends_at)) < now())::int as trials30,
             count(*) filter (where not plan_gift and trial_ends_at is not null and billing_status = 'active'
                              and trial_ends_at >= now() - interval '30 days' and trial_ends_at < now())::int as trials30_paying
      from subscribers`,
  ]);
  return {
    period: {
      visits: e.visits, signups: e.signups, confirmed: e.confirmed, trials: e.trials, premiumClicks: e.premium_clicks,
      paying: e.first_payments + (covers_period ? 0 : s.still_running), payingComplete: covers_period, payingStillRunning: covers_period ? 0 : s.still_running,
      ended: e.ended, endedPaid: e.ended_paid, endedUnpaid: e.ended_unpaid, endedUnknown: e.ended - e.ended_paid - e.ended_unpaid,
    },
    now: {
      subscribers: s.subscribers, pending: s.pending, unsubscribed: s.unsubscribed, trialing: s.trialing, trialingMonth: s.trialing_month, trialingQuarter: s.trialing_quarter,
      paying: s.paying, payingMonth: s.paying - s.paying_quarter, payingQuarter: s.paying_quarter, payingUnknown: s.paying_unknown,
      overdue: s.overdue, gifted: s.gifted, ending: s.ending, endedAllTime: e.all_ended,
    },
    trialOutcome: complete30
      ? { basis: "payments", paid: e.all_first_payments, finished: e.all_first_payments + e.all_unpaid, since: recorded_from }
      : { basis: "last30", paid: s.trials30_paying, finished: s.trials30, since: null },
    churn30: { lost: e.lost30, base: s.paying + s.overdue + e.lost30, complete: complete30 },
    recordedFrom: recorded_from,
  };
}

/** The currency the plans are priced in (site.config.ts: "$9.99"). */
export const PLAN_CURRENCY = "USD";

/**
 * Income per month from plans being paid for now: each monthly plan at the monthly price, each 3-month plan at a
 * third of its price; a paying plan whose interval isn't known counts as monthly (it is in `payingMonth`).
 * Before Stripe's fees and taxes. `ifTrialsConvert`: what today's free trials would add.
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
 * A recorded search's country filter. The site stores it as `place`; `country` is the visitor's own country code
 * (two capital letters, from the host). Searches recorded before that kept the filter in `country`, where the
 * visitor's code replaced it whenever the host knew the country: there, only a value that isn't such a code is a filter.
 */
const PLACE = (alias = "") => sql`coalesce(${sql.unsafe(alias)}props->>'place', case when ${sql.unsafe(alias)}props->>'country' !~ '^[A-Z]{2}$' then ${sql.unsafe(alias)}props->>'country' end)`;
/** The filters of a recorded search, without its keywords and result count, the country filter always under `country`. */
const SEARCH_FILTERS = sql`jsonb_strip_nulls((props - 'q'::text - 'results'::text - 'match'::text - 'country'::text - 'place'::text) || jsonb_build_object('country', ${PLACE()}))`;

const FILTER_NAMES: Record<string, string> = {
  org: "Organization", xorg: "Not at", xwhere: "Not in", country: "Country", region: "Region", grade: "Grade", category: "Category", type: "Contract",
  orgtype: "Employer type", lang: "Language", exp: "Experience", edu: "Education", posted: "Posted within", closing: "Closing within",
};
const FLAG_NAMES: Record<string, string> = {
  remote: "Remote only", intitle: "Keywords in titles only", hidelocal: "No local-only posts", hideintern: "No internships",
  hideconsult: "No consultancies", hidevol: "No volunteer posts", hidesecond: "No secondments",
};

/** One filter value in plain words: a country's or region's name, a grade as shown on the site, an organization's name when known. */
export function filterValueName(kind: string, value: string, orgNames: Map<string, string> = new Map()): string {
  if (kind === "org" || kind === "xorg") return orgNames.get(value) ?? value;
  if (kind === "country") return countryBySlug(value)?.name ?? countryByCode(value)?.name ?? value;
  if (kind === "orgtype") return ORG_TYPES.find((o) => o.value === value)?.name ?? value;
  if (kind === "region") return regionBySlug(value)?.name ?? value;
  if (kind === "xwhere") return placeValueName(value);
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

export async function organizationNames(slugs: string[]): Promise<Map<string, string>> {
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
export type SearchInsights = {
  keywords: KeywordSearch[];
  filters: FilterUse[];
  /**
   * When the site began to record every filter of a search (the country filter under its own name, and the filters
   * that take several values: category, contract, employer type, language, experience, education). Searches before
   * it only have keywords, organization, region and grade. Null: no search has been recorded that way yet.
   */
  allFiltersSince: Date | null;
};

/** The filters that can be counted one value at a time, in the order they are named. */
const COUNTED_FILTERS = ["org", "region", "grade", "category", "type", "orgtype", "lang", "exp", "edu", "xorg", "xwhere"] as const;

/** The most searched keywords (with how many of those searches found nothing) and the most used filter values. */
export async function searchInsights(range: Range): Promise<SearchInsights> {
  const [keywords, used, [since]] = await Promise.all([
    sql<KeywordSearch[]>`
      select lower(btrim(props->>'q')) as q, count(*)::int as n, count(*) filter (where props->>'results' = '0')::int as empty
      from events
      where type = 'search' and nullif(btrim(props->>'q'), '') is not null and ${range("created_at")}
      group by 1 order by n desc, 1 limit 10`,
    sql<{ kind: string; value: string; n: number }[]>`
      select f.kind, btrim(v.value) as value, count(*)::int as n
      from events e
      cross join lateral (
        select 'country' as kind, ${PLACE("e.")} as raw
        union all
        select k, e.props->>k from unnest(${COUNTED_FILTERS as unknown as string[]}::text[]) k
      ) f
      cross join lateral unnest(string_to_array(f.raw, ',')) v(value)
      where e.type = 'search' and ${range("e.created_at")} and f.raw is not null and btrim(v.value) <> ''
      group by 1, 2 order by n desc, 1, 2 limit 12`,
    sql<{ at: Date | null }[]>`
      select min(created_at) as at from events
      where type = 'search' and (props ? 'place' or (props ? 'category' and props->>'category' is not null))`,
  ]);
  const names = await organizationNames(used.filter((u) => u.kind === "org" || u.kind === "xorg").map((u) => u.value));
  return {
    keywords,
    filters: used.map((u) => ({ kind: u.kind, label: FILTER_NAMES[u.kind] ?? u.kind, value: filterValueName(u.kind, u.value, names), n: u.n })),
    allFiltersSince: since?.at ?? null,
  };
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
  // Counted on their own: the list above stops at 500 different searches.
  const [{ total, subscribers }] = await sql<{ total: number; subscribers: number }[]>`
    select count(*)::int as total, count(distinct ss.subscriber_id)::int as subscribers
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
    total,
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
