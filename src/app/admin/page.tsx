import siteConfig from "@site-config";
import Link from "next/link";
import { categoryName, formatDate } from "@/lib/site";
import { countryByCode } from "@/config/countries";
import { Flag } from "@/components/flag";
import { sql } from "@/lib/db";
import { registerOwnerNetwork } from "@/lib/analytics";
import { isEmailConfigured } from "@/lib/email";
import { BILLING_LIVE, PADDLE_ENV } from "@/lib/billing/live";
import { planPriceNumber } from "@/lib/early-access-copy";
import { checkMarkerKey } from "@/lib/billing/trial-markers";
import { pendingCancels, type PendingCancel } from "@/lib/billing/subscriptions";
import { openOpsEvents } from "@/lib/ops-events";
import { vacancyBreakdown } from "@/lib/jobs";
import { aiStatus, DEEPSEEK_EMPTY, DEEPSEEK_LOW, netlifyStatus } from "@/lib/ai-credit";
import { metaAdInsights } from "@/lib/meta-ads";
import { withAdNames, type CampaignRow } from "@/lib/campaign-view";
import { DAILY_JOB_STALE_HOURS, dailyJobFresh, readDailyJob, type DailyJobStatus } from "@/lib/heartbeat";
import { resolveBillingFlagAction, resolveOpsEventAction, sendTestEmailAction, syncNowAction } from "./actions";
import { BillingSelfCheck } from "./billing-check";
import { MetaCheck } from "./meta-check";
import { recentCapiEvents } from "@/lib/meta-capi";
import { requireAdmin } from "./guard";
import { AdminShell, Card, fmtDateTime, olderThanHours, Stat, StatusPill, Table } from "./ui";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ days?: string; period?: string; email?: string; rows?: string }> };

/** Days in the admin's figures start at midnight here (the operator's time zone, UTC+7). */
const ADMIN_TZ = "Asia/Ho_Chi_Minh";
// A page view brought by an ad: it carries an ad click id or a paid campaign tag, or came from Facebook or
// Instagram (where the only links to the site are the ads; a shared post would count as an ad too).
// A function, not a value: a fragment built when the module loads would need the database at build time.
const FROM_AD = () => sql`coalesce(props->'campaign' ? 'fbclid' or props->'campaign' ? 'msclkid'
  or lower(props->'campaign'->>'utm_medium') in ('cpc', 'ppc', 'paid', 'paid_social', 'paidsocial')
  or referrer ~* '(^|[.])(facebook|instagram)[.]com$', false)`;
/** The same ad test for a stored campaign object (a subscriber's first touch, or an event's props->'campaign'). */
const PAID_TAG = (col: string) => sql`coalesce(${sql.unsafe(col)} ? 'fbclid' or ${sql.unsafe(col)} ? 'msclkid'
  or lower(${sql.unsafe(col)}->>'utm_medium') in ('cpc', 'ppc', 'paid', 'paid_social', 'paidsocial'), false)`;
/** A missing column or table (before a migration has run) falls back; any other database error still shows. */
const ifNotMigrated = <T,>(fallback: T) => (e: unknown): T => {
  const code = (e as { code?: string } | null)?.code;
  if (code === "42703" || code === "42P01") return fallback;
  throw e;
};
const PERIODS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "7", label: "7 days" },
  { key: "30", label: "30 days" },
  { key: "90", label: "90 days" },
] as const;
type PeriodKey = (typeof PERIODS)[number]["key"];

/**
 * The window the figures cover: today or yesterday (midnight to midnight in ADMIN_TZ), or the last
 * 7, 30 or 90 days counted in whole days, today included. `range(col)` is the SQL test for a timestamp column.
 */
function periodOf(raw: string | undefined) {
  const key: PeriodKey = (PERIODS.map((p) => p.key) as string[]).includes(raw ?? "") ? (raw as PeriodKey) : "30";
  const today = sql`(date_trunc('day', now() at time zone ${ADMIN_TZ}) at time zone ${ADMIN_TZ})`;
  const days = key === "today" ? 1 : key === "yesterday" ? 1 : Number(key);
  const from = key === "yesterday" ? sql`(${today} - interval '1 day')` : sql`(${today} - make_interval(days => ${days - 1}))`;
  const until = key === "yesterday" ? today : sql`now()`;
  const range = (col: string) => sql`${sql.unsafe(col)} >= ${from} and ${sql.unsafe(col)} < ${until}`;
  // The same length of time just before, for the ▲/▼ comparison (today: yesterday up to this time of day).
  const prevRange = (col: string) =>
    sql`${sql.unsafe(col)} >= ${from} - make_interval(days => ${days}) and ${sql.unsafe(col)} < ${until} - make_interval(days => ${days})`;
  const title = key === "today" ? "today" : key === "yesterday" ? "yesterday" : `the last ${days} days`;
  // The same window as dates (YYYY-MM-DD in ADMIN_TZ), for Meta's ad spend.
  const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: ADMIN_TZ });
  const sinceDate = key === "yesterday" ? day(1) : day(days - 1);
  const untilDate = key === "yesterday" ? day(1) : day(0);
  return { key, days, from, until, range, prevRange, title, hourly: key === "today" || key === "yesterday", sinceDate, untilDate };
}

export default async function AdminHome({ searchParams }: Props) {
  await requireAdmin();
  // Today's connection is the owner's: other visits from it today aren't counted (the phone on the same Wi-Fi, too).
  await registerOwnerNetwork();
  const sp = await searchParams;
  const emailResult = typeof sp.email === "string" ? sp.email.slice(0, 200) : null;
  const period = periodOf(sp.period ?? sp.days);

  // Two batches of at most 6 queries: the connection pool has 6 connections (see src/lib/db.ts).
  const [[jobs], [subs], lastRuns, [feeds], [ev], daily] = await Promise.all([
    sql<{ active: number; closed: number; removed: number; new7: number; demo: number }[]>`
      select count(*) filter (where status = 'active')::int as active,
             count(*) filter (where status in ('expired', 'archived'))::int as closed,
             count(*) filter (where status = 'removed')::int as removed,
             count(*) filter (where status = 'active' and first_seen_at >= now() - interval '7 days')::int as new7,
             count(*) filter (where is_demo)::int as demo
      from jobs`,
    sql<{ alerts: number; pending: number; waitlist: number; waitlist_pending: number; unsub: number }[]>`
      select count(*) filter (where status = 'confirmed' and wants_alerts)::int as alerts,
             count(*) filter (where status = 'pending')::int as pending,
             count(*) filter (where status = 'confirmed' and premium_waitlist)::int as waitlist,
             count(*) filter (where status = 'pending' and premium_waitlist)::int as waitlist_pending,
             count(*) filter (where status = 'unsubscribed')::int as unsub
      from subscribers`,
    sql<{ id: number; status: string; trigger: string; started_at: Date; jobs_created: number; jobs_updated: number; duplicates: number; items_failed: number; feeds_failed: number; message: string | null }[]>`
      select id, status, trigger, started_at, jobs_created, jobs_updated, duplicates, items_failed, feeds_failed, message
      from sync_runs order by id desc limit 5`,
    sql<{ total: number; active: number; erroring: number }[]>`
      select count(*)::int as total, count(*) filter (where is_active)::int as active,
             count(*) filter (where is_active and last_status = 'error')::int as erroring from feeds`,
    sql<{ visitors: number; visitors_new: number; visitors_returning: number; pageviews: number; job_views: number; job_views_site: number; searches: number; apply: number; apply_email: number; cta: number; book: number; partner: number; alert_signups: number; waitlist_signups: number; confirmed: number; ads: number; trials: number }[]>`
      select count(distinct visitor) filter (where type = 'pageview')::int as visitors,
             count(distinct visitor) filter (where type = 'pageview' and ${FROM_AD()})::int as ads,
             count(*) filter (where type = 'trial_started')::int as trials,
             count(distinct visitor) filter (where type = 'pageview' and props->>'returning' = 'false')::int as visitors_new,
             count(distinct visitor) filter (where type = 'pageview' and props->>'returning' = 'true')::int as visitors_returning,
             count(*) filter (where type = 'pageview')::int as pageviews,
             count(*) filter (where type = 'job_view')::int as job_views,
             count(*) filter (where type = 'job_view' and coalesce(props->>'via', '') <> 'email')::int as job_views_site,
             count(*) filter (where type = 'search')::int as searches,
             count(*) filter (where type = 'apply_click')::int as apply,
             count(*) filter (where type = 'apply_click' and props->>'via' = 'email')::int as apply_email,
             count(*) filter (where type = 'premium_cta_click')::int as cta,
             count(*) filter (where type = 'book_click')::int as book,
             count(*) filter (where type = 'partner_click')::int as partner,
             count(*) filter (where type = 'alert_signup')::int as alert_signups,
             count(*) filter (where type = 'waitlist_signup')::int as waitlist_signups,
             count(*) filter (where type = 'alert_confirmed')::int as confirmed
      from events where ${period.range("created_at")}`,
    // Day by day (hour by hour for today or yesterday), in the admin's time zone.
    sql<{ day: string; visitors: number; visitors_new: number; visitors_returning: number; organic: number; ads: number; countries: [string, number][] | null; pageviews: number; job_views: number; apply: number; book: number; signups: number }[]>`
      with b as (
        select g as start, g + ${period.hourly ? sql`interval '1 hour'` : sql`interval '1 day'`} as stop
        from generate_series(${period.from}, ${period.hourly ? sql`${period.from} + interval '23 hours'` : sql`${period.until} - interval '1 second'`},
                             ${period.hourly ? sql`interval '1 hour'` : sql`interval '1 day'`}) g
      ),
      -- Each visitor once per day (or hour), with their country, and counted as from an ad when any of their page views then was.
      pv as (
        select b.start, e.visitor, max(e.props->>'country') as country, bool_or(${FROM_AD()}) as from_ad
        from b join events e on e.created_at >= b.start and e.created_at < b.stop
        where e.type = 'pageview' and e.visitor is not null
        group by b.start, e.visitor
      ),
      src as (
        select start, count(*) filter (where not from_ad)::int as organic, count(*) filter (where from_ad)::int as ads
        from pv group by start
      ),
      -- Visitors by country in each day (or hour), most first.
      cc as (
        select start, jsonb_agg(jsonb_build_array(country, n) order by n desc, country) as countries
        from (select start, country, count(*)::int as n from pv where country is not null group by start, country) x
        group by start
      )
      select to_char(b.start at time zone ${ADMIN_TZ}, ${period.hourly ? "HH24:00" : "YYYY-MM-DD"}) as day,
             count(distinct e.visitor) filter (where e.type = 'pageview')::int as visitors,
             count(distinct e.visitor) filter (where e.type = 'pageview' and e.props->>'returning' = 'false')::int as visitors_new,
             count(distinct e.visitor) filter (where e.type = 'pageview' and e.props->>'returning' = 'true')::int as visitors_returning,
             count(*) filter (where e.type = 'pageview')::int as pageviews,
             count(*) filter (where e.type = 'job_view')::int as job_views,
             count(*) filter (where e.type = 'apply_click')::int as apply,
             count(*) filter (where e.type = 'book_click')::int as book,
             count(*) filter (where e.type = 'alert_signup')::int as signups,
             coalesce(max(src.organic), 0)::int as organic,
             coalesce(max(src.ads), 0)::int as ads,
             cc.countries
      from b left join events e on e.created_at >= b.start and e.created_at < b.stop
             left join src on src.start = b.start
             left join cc on cc.start = b.start
      group by b.start, cc.countries order by b.start`,
  ]);
  const [topCats, topOrgs, topSearches, topJobs, referrers, countries] = await Promise.all([
    sql<{ category: string; views: number; applies: number }[]>`
      select j.category, count(*) filter (where e.type = 'job_view')::int as views, count(*) filter (where e.type = 'apply_click')::int as applies
      from events e join jobs j on j.id = e.job_id
      where e.type in ('job_view', 'apply_click') and ${period.range("e.created_at")}
      group by j.category order by views desc limit 8`,
    sql<{ name: string; views: number; applies: number }[]>`
      select coalesce(o.name, 'Not specified') as name, count(*) filter (where e.type = 'job_view')::int as views, count(*) filter (where e.type = 'apply_click')::int as applies
      from events e join jobs j on j.id = e.job_id left join organizations o on o.id = j.organization_id
      where e.type in ('job_view', 'apply_click') and ${period.range("e.created_at")}
      group by 1 order by views desc limit 8`,
    sql<{ q: string; n: number }[]>`
      select lower(props->>'q') as q, count(*)::int as n from events
      where type = 'search' and props->>'q' is not null and ${period.range("created_at")}
      group by 1 order by n desc limit 10`,
    sql<{ id: number; title: string; applies: number }[]>`
      select j.id, j.title, count(*)::int as applies from events e join jobs j on j.id = e.job_id
      where e.type = 'apply_click' and ${period.range("e.created_at")}
      group by j.id, j.title order by applies desc limit 8`,
    sql<{ referrer: string; visitors: number }[]>`
      select referrer, count(distinct visitor)::int as visitors from events
      where type = 'pageview' and referrer is not null and ${period.range("created_at")}
      group by referrer order by visitors desc limit 10`,
    // Visitors by country (recorded from 29 November 2026: the host's geolocation, two-letter code only).
    // Organic and from ads: each visitor once per country, from an ad when any of their page views was (FROM_AD).
    sql<{ cc: string | null; visitors: number; organic: number; ads: number; returning: number; job_views: number; applies: number }[]>`
      with v as (
        select props->>'country' as cc, visitor, bool_or(${FROM_AD()}) as from_ad
        from events
        where type = 'pageview' and visitor is not null and ${period.range("created_at")}
        group by 1, 2
      ),
      src as (
        select cc, count(*) filter (where not from_ad)::int as organic, count(*) filter (where from_ad)::int as ads
        from v group by cc
      ),
      t as (
        select props->>'country' as cc,
               count(distinct visitor) filter (where type = 'pageview')::int as visitors,
               count(distinct visitor) filter (where type = 'pageview' and props->>'returning' = 'true')::int as returning,
               count(*) filter (where type = 'job_view')::int as job_views,
               count(*) filter (where type = 'apply_click')::int as applies
        from events
        where type in ('pageview', 'job_view', 'apply_click') and ${period.range("created_at")}
        group by 1
      )
      select t.*, coalesce(src.organic, 0)::int as organic, coalesce(src.ads, 0)::int as ads
      from t left join src on src.cc is not distinct from t.cc
      order by t.visitors desc, t.job_views desc limit 20`,
  ]);

  // campaignStats runs two queries itself, so it goes first (at most 6 queries at once).
  // The previous window of the same length rides along, for the comparison arrows.
  const [campaignVisits, adInsights, [prev]] = await Promise.all([
    campaignStats(period.range),
    metaAdInsights(period.sinceDate, period.untilDate),
    sql<{ visitors: number; ads: number; apply: number; apply_email: number; alert_signups: number }[]>`
      select count(distinct visitor) filter (where type = 'pageview')::int as visitors,
             count(distinct visitor) filter (where type = 'pageview' and ${FROM_AD()})::int as ads,
             count(*) filter (where type = 'apply_click')::int as apply,
             count(*) filter (where type = 'apply_click' and props->>'via' = 'email')::int as apply_email,
             count(*) filter (where type = 'alert_signup')::int as alert_signups
      from events where ${period.prevRange("created_at")}`,
  ]);
  const campaigns = withAdNames(campaignVisits, adInsights);
  const [[ct], [adConfirmed], planChoices, [bill], [adTrials]] = await Promise.all([
    // Concept test: each paid-ad visitor (an ad click id or a paid tag, as for the trials it is compared with) counted once,
    // "converted" if that same visitor later joined early access the same day (the visitor code changes daily).
    sql<{ visitors: number; converted: number }[]>`
      with landings as (
        select distinct on (visitor) visitor, created_at from events
        where type = 'pageview' and visitor is not null
          and ${PAID_TAG("props->'campaign'")}
        order by visitor, created_at
      )
      select count(*)::int as visitors,
             count(*) filter (where exists (
               select 1 from events e where e.type = 'waitlist_signup' and e.visitor = l.visitor
                 and e.created_at >= l.created_at and e.created_at < l.created_at + interval '1 day'
             ))::int as converted
      from landings l`,
    sql<{ n: number }[]>`
      select count(*)::int as n from subscribers
      where status = 'confirmed' and premium_waitlist
        and ${PAID_TAG("attribution")}`,
    sql<{ plan: string; n: number }[]>`
      select props->>'plan' as plan, count(*)::int as n from events where type = 'plan_choice' group by 1`,
    // Paid alerts (Paddle). Before migration 004 these columns don't exist yet, so fall back to zeros.
    sql<{ trialing: number; active: number; gifted: number; past_due: number; canceled: number; active_month: number; active_quarter: number; canceled_30: number }[]>`
      select count(*) filter (where billing_status = 'trialing')::int as trialing,
             count(*) filter (where billing_status = 'active' and not plan_gift)::int as active,
             count(*) filter (where billing_status = 'active' and plan_gift)::int as gifted,
             count(*) filter (where billing_status in ('past_due', 'paused'))::int as past_due,
             count(*) filter (where billing_status = 'canceled')::int as canceled,
             count(*) filter (where billing_status = 'active' and not plan_gift and plan_interval = 'month')::int as active_month,
             count(*) filter (where billing_status = 'active' and not plan_gift and plan_interval = 'quarter')::int as active_quarter,
             count(*) filter (where billing_status = 'canceled' and canceled_at >= now() - interval '30 days')::int as canceled_30
      from subscribers`.catch(ifNotMigrated([{ trialing: 0, active: 0, gifted: 0, past_due: 0, canceled: 0, active_month: 0, active_quarter: 0, canceled_30: 0 }])),
    // Concept test once billing is live: trials started by visitors who came from paid ads
    // (the subscriber's first-touch campaign is stored on the trial_started event).
    sql<{ n: number }[]>`
      select count(*)::int as n from events
      where type = 'trial_started'
        and ${PAID_TAG("props->'campaign'")}`,
  ]);
  // Subscriptions the webhook held back or couldn't fully check (see db/migrations/010_billing_integrity.sql).
  // A cancel the daily job still retries shows "Cancel still pending" instead of "Mark dealt with",
  // and stays listed even if it was marked dealt with before.
  const pending = await pendingCancels({ limit: 50 }).catch((): PendingCancel[] => []);
  const pendingKeys = new Set(pending.map((p) => `${p.subscription_id}|${p.kind}`));
  const flags = await sql<{ subscription_id: string; kind: string; customer_id: string | null; detail: string | null; updated_at: Date; email: string | null }[]>`
    select f.subscription_id, f.kind, f.customer_id, f.detail, f.updated_at, s.email
    from billing_flags f left join subscribers s on s.id = f.subscriber_id
    where f.resolved_at is null or f.subscription_id || '|' || f.kind = any(${[...pendingKeys]}::text[])
    order by f.updated_at desc limit 20`.catch(ifNotMigrated([]));
  // Unexpected errors from the webhook and the scheduled jobs, and whether the scheduled jobs
  // use the same trial-marker secret as this site (see src/lib/billing/trial-markers.ts).
  // The daily job's heartbeat (src/lib/heartbeat.ts): stored at the end of each successful run.
  const [opsEvents, markerKey, dailyJob, ai, netlify, vac] = await Promise.all([
    openOpsEvents(),
    checkMarkerKey().catch(() => ({ status: "unknown" as const })),
    readDailyJob().catch((): DailyJobStatus => ({ at: null, billing: null })),
    // The paid AI services: this month's Claude spend against the budget, and DeepSeek's balance (src/lib/ai-credit.ts).
    aiStatus(),
    // Netlify credits spent on deploys this billing period (the balance itself isn't readable from Netlify).
    netlifyStatus(),
    // The number visitors see, and why the other active rows aren't listed (src/lib/jobs.ts).
    vacancyBreakdown(),
  ]);
  // Monthly recurring revenue estimate: paying subscribers only (not trials), 3-month plans counted at a third. Before Paddle's fees and taxes.
  const mrr = bill.active_month * planPriceNumber("month") + (bill.active_quarter * planPriceNumber("quarter")) / 3;
  const money = (x: number) => `$${x.toFixed(2)}`;
  const planCount = (k: string) => planChoices.find((p) => p.plan === k)?.n ?? 0;
  const test = siteConfig.conceptTest;
  const adVisitors = ct.visitors;
  // While billing is off, a conversion is joining early access; once it is live, starting a free trial.
  const adSignups = BILLING_LIVE ? adTrials.n : ct.converted;
  const converted = BILLING_LIVE ? "started a free trial" : "joined early access";
  const adRate = adVisitors ? adSignups / adVisitors : 0;
  const pct = (x: number) => `${(x * 100).toFixed(1).replace(/\.0$/, "")}%`;
  const verdict =
    adVisitors < test.minVisitors
      ? { tone: "bg-mist text-ink", title: "Collecting data", text: `${adVisitors} of ${test.minVisitors} ad visitors so far. Current rate ${pct(adRate)}; no verdict yet.` }
      : adRate >= test.successRate
        ? { tone: "bg-remote-bg text-remote", title: "Passed", text: `${pct(adRate)} of ${adVisitors} ad visitors ${converted} (target ${pct(test.successRate)}).${BILLING_LIVE ? "" : " Worth building real billing."}` }
        : adRate < test.failRate
          ? { tone: "bg-[#fde8e8] text-[#9b1c1c]", title: "Failed", text: `${pct(adRate)} of ${adVisitors} ad visitors (below ${pct(test.failRate)}). People don't want to pay for alerts at this price or with this message.` }
          : { tone: "bg-signal-bg text-signal", title: "Unclear", text: `${pct(adRate)} of ${adVisitors} ad visitors, between ${pct(test.failRate)} and ${pct(test.successRate)}. Try a different ad message or price before deciding.` };
  const lastOk = lastRuns.find((r) => r.status === "success" || r.status === "partial");
  const warnings: React.ReactNode[] = [];
  // AI credit: amber when close, red (the "Errors to look at" list) once a service has refused for lack of credit.
  const usd = (x: number) => `$${x.toFixed(2)}`;
  if (ai.claudeMonthUsd >= ai.budget) {
    warnings.push(<>Claude API: this month&apos;s CV matching has cost {usd(ai.claudeMonthUsd)}, the whole {usd(ai.budget)} budget. Matching stops when your credit or the Console&apos;s spend limit runs out: top up or raise the limit in the Claude Console.</>);
  } else if (ai.claudeMonthUsd >= ai.budget * 0.8) {
    warnings.push(<>Claude API: this month&apos;s CV matching has cost {usd(ai.claudeMonthUsd)}, {Math.round((ai.claudeMonthUsd / ai.budget) * 100)}% of the {usd(ai.budget)} budget. Check your credit and spend limit in the Claude Console.</>);
  }
  if (netlify.deployCredits !== null && netlify.deployCredits >= netlify.monthly * 0.5) {
    warnings.push(<>Netlify: {netlify.deploys} production deploys since {formatDate(netlify.since)} have used about {netlify.deployCredits} of your {netlify.monthly.toLocaleString("en-US")} monthly credits, before traffic. Hold further deploys until the credits reset, and check Netlify&apos;s usage page.</>);
  }
  // Thresholds in US dollars; a balance held in another currency is only shown.
  const dsUsd = ai.deepseek?.currency === "USD";
  if (ai.deepseek && (!ai.deepseek.available || (dsUsd && ai.deepseek.amount < DEEPSEEK_EMPTY))) {
    warnings.push(<>DeepSeek: the balance is {usd(ai.deepseek.amount)}{ai.deepseek.available ? ", nearly empty" : " and calls are refused"}. Vacancy details stop being filled in when it runs out: top up at platform.deepseek.com.</>);
  } else if (ai.deepseek && dsUsd && ai.deepseek.amount < DEEPSEEK_LOW) {
    warnings.push(<>DeepSeek: the balance is down to {usd(ai.deepseek.amount)}. Top up at platform.deepseek.com soon.</>);
  }
  if (feeds.active === 0) warnings.push(<>No active feeds. <Link href="/admin/feeds" className="underline">Add your Inoreader feed</Link>.</>);
  if (feeds.erroring) warnings.push(<>{feeds.erroring} feed(s) failed at the last sync. <Link href="/admin/feeds" className="underline">Check feeds</Link>.</>);
  if (!lastOk) warnings.push(<>No successful import yet. Use &quot;Sync now&quot; to run the first one.</>);
  else if (olderThanHours(lastOk.started_at, 8)) warnings.push(<>The last successful import was over 8 hours ago. Check that the scheduled sync (GitHub Actions) is running.</>);
  if (!dailyJobFresh(dailyJob.at)) {
    warnings.push(dailyJob.at
      ? <>The daily job (emails and billing safety checks) last finished successfully {fmtDateTime(dailyJob.at)}, over {DAILY_JOB_STALE_HOURS} hours ago. Check the &quot;Scheduled jobs&quot; workflow in GitHub Actions: unconfirmed trials aren&apos;t canceled while it is stopped.</>
      : <>The daily job (emails and billing safety checks) hasn&apos;t recorded a successful run yet. Check the &quot;Scheduled jobs&quot; workflow in GitHub Actions.</>);
  }
  const billingRun = dailyJob.billing && !("skipped" in dailyJob.billing) ? dailyJob.billing : null;
  if (billingRun && (billingRun.unconfirmed.failed || billingRun.cancelRetries.failed || billingRun.customers.mismatch)) {
    warnings.push(<>The last daily billing check had problems: {billingRun.unconfirmed.failed + billingRun.cancelRetries.failed} cancel(s) failed, {billingRun.customers.mismatch} customer mismatch(es). Open &quot;Tools&quot; at the bottom of this page for details.</>);
  }
  if (!isEmailConfigured()) warnings.push(<>Email isn&apos;t set up (RESEND_API_KEY missing). Sign-ups are saved but no confirmation or alert emails are sent.</>);
  if (!process.env.CRON_SECRET) warnings.push(<>CRON_SECRET is missing, so the /api/cron addresses are switched off.</>);
  if (markerKey.status === "missing") {
    warnings.push(<>Neither ANALYTICS_SALT nor CRON_SECRET is set on this site, so the one-free-trial check can&apos;t read trial markers. Set them, using exactly the same values on Netlify and in GitHub.</>);
  } else if (markerKey.status === "mismatch") {
    warnings.push(<>The scheduled jobs (GitHub Actions) use a different ANALYTICS_SALT or CRON_SECRET from this site (last seen {fmtDateTime(markerKey.storedAt)}). Trial markers they write won&apos;t match here, so a deleted address could start a second free trial. Use exactly the same values on Netlify and in GitHub.</>);
  }
  if (jobs.demo) warnings.push(<>{jobs.demo} demo listings are in the database. Remove them with <code>npm run demo:clear</code> before launch.</>);

  // Newest first; hours with no activity are left out. Only the last 7 rows unless asked for all.
  const dayRows = [...daily].reverse().filter((d) => !period.hourly || d.pageviews + d.job_views + d.apply + d.book + d.signups > 0);
  const showAllDays = sp.rows === "all";
  const rate = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : "—");

  return (
    <AdminShell
      title="Overview"
      active="/admin"
      actions={
        <div className="flex gap-2">
          <form action={sendTestEmailAction}>
            <button className="rounded-lg border border-rule px-4 py-2 text-sm font-semibold text-ink hover:bg-mist">Send test email</button>
          </form>
          <form action={syncNowAction}>
            <button className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-accent">Sync now</button>
          </form>
        </div>
      }
    >
      {emailResult ? (
        <Card className={`mb-6 ${emailResult.startsWith("sent") ? "bg-remote-bg" : "border-[#f0d9b5] bg-signal-bg"}`}>
          <p className="text-sm text-ink">Test email {emailResult}</p>
        </Card>
      ) : null}
      {warnings.length ? (
        <Card className="mb-6 border-[#f0d9b5] bg-signal-bg">
          <div className="mb-2 text-sm font-semibold text-ink">Needs attention ({warnings.length})</div>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </Card>
      ) : !opsEvents.length && !flags.length ? (
        <Card className="mb-6 bg-remote-bg">
          <p className="text-sm font-medium text-remote">No warnings, errors or billing flags.</p>
        </Card>
      ) : null}

      <Card className="mb-6">
        <div className="text-sm text-slate">Paid services</div>
        <div className="mt-2 grid gap-3 text-sm sm:grid-cols-3">
          <p className="text-ink">
            <span className="font-semibold">Netlify</span> (hosting):{" "}
            {netlify.deploys === null ? <>deploy count not available (database not reachable or migration 051 not applied).</> : <>{netlify.deploys} production {netlify.deploys === 1 ? "deploy" : "deploys"} since {formatDate(netlify.since)}, about{" "}
            {netlify.deployCredits} of {netlify.monthly.toLocaleString("en-US")} credits.</>}
            <span className="block text-xs text-slate">Traffic credits (requests, bandwidth, server time) show only on Netlify&apos;s Usage page, which also emails you at 50%, 75% and 100%.</span>
          </p>
          <p className="text-ink">
            <span className="font-semibold">Claude</span> (CV matching): {usd(ai.claudeMonthUsd)} this month of a {usd(ai.budget)} budget
            {ai.claudeCalls ? <span className="text-slate"> ({ai.claudeCalls} calls)</span> : null}.
            <span className="block text-xs text-slate">Your remaining credit shows only in the Claude Console. Set AI_MONTHLY_BUDGET_USD on Netlify to your spend limit.</span>
          </p>
          <p className="text-ink">
            <span className="font-semibold">DeepSeek</span> (vacancy details): {ai.deepseek ? <>{ai.deepseek.currency === "USD" ? usd(ai.deepseek.amount) : `${ai.deepseek.amount.toFixed(2)} ${ai.deepseek.currency}`} left</> : "balance not read yet"}
            {ai.deepseek ? <span className="block text-xs text-slate">Checked {fmtDateTime(new Date(ai.deepseek.at))}, at each scheduled import.</span> : <span className="block text-xs text-slate">Read at each scheduled import from the next deploy.</span>}
          </p>
        </div>
      </Card>

      {opsEvents.length ? (
        <div className="mb-6">
          <h3 className="mb-2 text-base font-semibold text-ink">Errors to look at ({opsEvents.length})</h3>
          <Table head={["Last seen", "Where", "What happened", "Times", ""]}>
            {opsEvents.map((o) => (
              <tr key={o.id}>
                <td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(o.last_at)}</td>
                <td className="px-4 py-2">{OPS_LABELS[o.source] ?? o.source}</td>
                <td className="px-4 py-2">{o.message}</td>
                <td className="px-4 py-2">{o.count}{o.count > 1 ? <span className="text-slate">, since {fmtDateTime(o.first_at)}</span> : null}</td>
                <td className="px-4 py-2">
                  <form action={resolveOpsEventAction}>
                    <input type="hidden" name="id" value={o.id} />
                    <button className="text-accent hover:underline">Mark dealt with</button>
                  </form>
                </td>
              </tr>
            ))}
          </Table>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Listed vacancies" value={vac.listed} hint={`As on the site. ${vac.active} active in the database: ${[vac.duplicates ? `${vac.duplicates} duplicate copies` : "", vac.held ? `${vac.held} waiting for details` : "", vac.pastDeadline ? `${vac.pastDeadline} past the closing date (closed at the next import)` : ""].filter(Boolean).join(", ") || "all listed"}. ${jobs.new7} new this week; ${jobs.closed} closed; ${jobs.removed} removed.`} />
        <Stat label="Alert subscribers" value={subs.alerts} hint={`${subs.pending} awaiting confirmation; ${subs.unsub} unsubscribed`} />
        <Stat label="Premium waitlist" value={subs.waitlist} hint={`${subs.waitlist_pending} more awaiting confirmation`} />
        <Stat label="Feeds" value={`${feeds.active}/${feeds.total}`} hint={lastOk ? `Last import ${fmtDateTime(lastOk.started_at)}` : "Never imported"} />
      </div>

      <h2 className="mt-10 text-xl font-semibold text-ink">Paid alerts {BILLING_LIVE ? `(Paddle ${PADDLE_ENV})` : "(billing not switched on)"}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="In free trial" value={bill.trialing} hint="card on file, not charged yet" />
        <Stat label="Paying" value={bill.active} hint={`${bill.active_month} monthly, ${bill.active_quarter} on 3 months${bill.past_due ? `; ${bill.past_due} payment overdue or paused` : ""}${bill.gifted ? `; plus ${bill.gifted} free (given by you)` : ""}`} />
        <Stat label="Canceled" value={bill.canceled} hint={`${bill.canceled_30} in the last 30 days`} />
        <Stat label="MRR estimate" value={money(mrr)} hint="paying only; 3-month plans ÷ 3; before Paddle fees and tax" />
      </div>
      {flags.length ? (
        <div className="mt-4">
          <h3 className="mb-2 text-base font-semibold text-ink">Billing flags ({flags.length})</h3>
          <Table head={["When", "What", "Subscriber", "Paddle subscription", "Details", ""]}>
            {flags.map((f) => (
              <tr key={`${f.subscription_id}|${f.kind}`}>
                <td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(f.updated_at)}</td>
                <td className="px-4 py-2">{FLAG_LABELS[f.kind] ?? f.kind}</td>
                <td className="px-4 py-2">{f.email ?? "—"}</td>
                <td className="px-4 py-2 font-mono text-xs">{f.subscription_id}{f.customer_id ? <><br />{f.customer_id}</> : null}</td>
                <td className="px-4 py-2">{f.detail}</td>
                <td className="px-4 py-2">
                  {pendingKeys.has(`${f.subscription_id}|${f.kind}`) ? (
                    <span className="whitespace-nowrap text-slate">Cancel still pending</span>
                  ) : (
                    <form action={resolveBillingFlagAction}>
                      <input type="hidden" name="subscription_id" value={f.subscription_id} />
                      <input type="hidden" name="kind" value={f.kind} />
                      <button className="text-accent hover:underline">Mark dealt with</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </div>
      ) : null}

      <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-ink">Is the site useful? Figures for {period.title}</h2>
        <div className="flex flex-wrap gap-1 text-sm">
          {PERIODS.map((p) => (
            <Link key={p.key} href={`/admin?period=${p.key}`} className={`rounded-md px-3 py-1 ${p.key === period.key ? "bg-brand text-white" : "text-slate hover:bg-paper"}`}>{p.label}</Link>
          ))}
        </div>
      </div>
      <div className={`mt-4 rounded-xl p-4 ${verdict.tone}`}>
        <div className="text-sm font-medium">Concept test (all time): {verdict.title}</div>
        <div className="mt-1 text-sm">{verdict.text}</div>
        <div className="mt-1 text-xs opacity-80">
          Rule set before launch: pass at {pct(test.successRate)} or more, fail below {pct(test.failRate)}, from at least {test.minVisitors} visitors arriving from paid ads. Change it in site.config.ts.
          {BILLING_LIVE ? " Billing is live, so a conversion is a free trial started by an ad visitor (card required)." : " A conversion is joining early access."}
        </div>
        <div className="mt-2 text-sm">
          Ad sign-ups that confirmed their email: {adConfirmed.n}. &quot;Which plan would you choose?&quot; (all sign-ups): {planCount("monthly")} monthly,{" "}
          {planCount("three_months")} 3 months, {planCount("would_not_pay")} wouldn&apos;t pay.
        </div>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Visitors" value={<>{ev.visitors}<Change now={ev.visitors} before={prev.visitors} /></>} hint={`daily visitors, added up; ▲▼ compare with the ${period.days === 1 ? "day" : `${period.days} days`} before; ${ev.visitors_new} new, ${ev.visitors_returning} returning; ${ev.pageviews} page views`} />
        <Stat label="Organic visitors" value={<>{ev.visitors - ev.ads}<Change now={ev.visitors - ev.ads} before={prev.visitors - prev.ads} /></>} hint={`not from ads (search engines, direct visits, other sites); ${ev.ads} came from ads`} />
        <Stat label="Apply clicks" value={<>{ev.apply}<Change now={ev.apply} before={prev.apply} /></>} hint={`${rate(ev.apply - ev.apply_email, ev.job_views_site)} of job views on the site; ${ev.apply_email} more from emails`} />
        <Stat label="Job views" value={ev.job_views} hint={`${ev.searches} filtered searches`} />
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Alert sign-ups" value={<>{ev.alert_signups}<Change now={ev.alert_signups} before={prev.alert_signups} /></>} hint={`${ev.confirmed} confirmations; ${rate(ev.alert_signups, ev.visitors)} of visitors signed up`} />
        <Stat label="Premium button clicks" value={ev.cta} hint={`${ev.trials} free trials started${ev.waitlist_signups ? `; ${ev.waitlist_signups} joined early access` : ""}`} />
        <Stat label="EPSO book clicks" value={ev.book} hint="Clicks on the book box (EU institution pages). Sales show in your KDP reports." />
        <Stat label="Partner link clicks" value={ev.partner} hint="Clicks on partner offers (SafetyWing and others) on vacancy pages. Earnings show in each partner's dashboard." />
      </div>

      <Card className="mt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-sm text-slate">{period.hourly ? "Organic visitors by hour" : "Organic visitors by day"}</div>
          <div className="flex items-center gap-4 text-xs text-slate">
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-brand" />Organic ({ev.visitors - ev.ads} in all)</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-0 w-5 border-t-2 border-dashed border-[#e05a47]" />From ads ({ev.ads} in all)</span>
          </div>
        </div>
        <VisitsLine points={daily.map((d) => ({ label: period.hourly ? d.day : dayLabel(d.day), organic: d.organic, ads: d.ads }))} />
      </Card>

      <div className="mt-6">
        <Table head={[period.hourly ? "Hour" : "Day", "Visitors", "Countries", "New", "Returning", "Organic", "From ads", "Page views", "Job views", "Apply clicks", "Book clicks", "Alert sign-ups"]}>
          {(showAllDays ? dayRows : dayRows.slice(0, 7)).map((d) => (
            <tr key={d.day}>
              <td className="px-4 py-2 whitespace-nowrap">{period.hourly ? d.day : dayLabel(d.day)}</td>
              <td className="px-4 py-2 tabular-nums">{d.visitors}</td>
              <td className="px-4 py-2"><Countries list={d.countries} /></td>
              {[d.visitors_new, d.visitors_returning, d.organic, d.ads, d.pageviews, d.job_views, d.apply, d.book, d.signups].map((n, i) => <td key={i} className="px-4 py-2 tabular-nums">{n}</td>)}
            </tr>
          ))}
          {daily.every((d) => d.pageviews === 0) ? <tr><td colSpan={12} className="px-4 py-3 text-slate">No visits in this period</td></tr> : null}
        </Table>
        {!showAllDays && dayRows.length > 7 ? (
          <Link href={`/admin?period=${period.key}&rows=all`} className="mt-2 inline-block text-sm font-medium text-accent hover:underline">
            Show all {dayRows.length} {period.hourly ? "hours" : "days"}
          </Link>
        ) : null}
        <p className="mt-2 text-sm text-slate">
          Days run from midnight to midnight Vietnam time (UTC+7). New and returning: whether the browser had visited on an earlier
          day (counted from 29 November 2026; browsers whose storage is off or blocked are in neither). Organic: not brought by an ad
          (search engines, direct visits, other sites); from ads: an ad click or paid campaign tag, or a visit from Facebook or Instagram. Your own visits aren&apos;t counted from any browser where you
          have opened this admin page in the last year; to leave out another device, such as your phone, open the admin page on it once.
          Visits from the internet connection you open this page on are also left out for the rest of that day, including other people on the same Wi-Fi.
        </p>
      </div>

      <div className="mt-6">
        <Table head={["Country", "Visitors", "Organic", "From ads", "Returning", "Job views", "Apply clicks"]}>
          {countries.map((c) => (
            <tr key={c.cc ?? "unknown"}>
              <td className="px-4 py-2">{c.cc ? <span className="inline-flex items-center gap-2"><Flag code={c.cc} />{countryByCode(c.cc)?.name ?? c.cc}</span> : <span className="text-slate">Not known</span>}</td>
              {[c.visitors, c.organic, c.ads, c.returning, c.job_views, c.applies].map((n, i) => <td key={i} className="px-4 py-2 tabular-nums">{n}</td>)}
            </tr>
          ))}
          {countries.length === 0 ? <tr><td colSpan={7} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
        </Table>
        <p className="mt-2 text-sm text-slate">The 20 countries with the most visitors. Countries are recorded from 29 November 2026; earlier visits show as &quot;Not known&quot;.</p>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Table head={["Category", "Job views", "Apply clicks"]}>
          {topCats.map((c) => <tr key={c.category}><td className="px-4 py-2">{categoryName(c.category)}</td><td className="px-4 py-2 tabular-nums">{c.views}</td><td className="px-4 py-2 tabular-nums">{c.applies}</td></tr>)}
          {topCats.length === 0 ? <tr><td colSpan={3} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
        </Table>
        <Table head={["Organization", "Job views", "Apply clicks"]}>
          {topOrgs.map((o) => <tr key={o.name}><td className="px-4 py-2">{o.name}</td><td className="px-4 py-2 tabular-nums">{o.views}</td><td className="px-4 py-2 tabular-nums">{o.applies}</td></tr>)}
          {topOrgs.length === 0 ? <tr><td colSpan={3} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
        </Table>
        <Table head={["Top keyword searches", "Searches"]}>
          {topSearches.map((s) => <tr key={s.q}><td className="px-4 py-2">{s.q}</td><td className="px-4 py-2 tabular-nums">{s.n}</td></tr>)}
          {topSearches.length === 0 ? <tr><td colSpan={2} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
        </Table>
        <Table head={["Most-applied jobs", "Apply clicks"]}>
          {topJobs.map((j) => <tr key={j.id}><td className="px-4 py-2">{j.title}</td><td className="px-4 py-2 tabular-nums">{j.applies}</td></tr>)}
          {topJobs.length === 0 ? <tr><td colSpan={2} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
        </Table>
        <Table head={["Referring site", "Visitors"]}>
          {referrers.map((r) => <tr key={r.referrer}><td className="px-4 py-2">{r.referrer}</td><td className="px-4 py-2 tabular-nums">{r.visitors}</td></tr>)}
          {referrers.length === 0 ? <tr><td colSpan={2} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
        </Table>
      </div>

      <h2 className="mt-10 text-xl font-semibold text-ink">Campaigns (ads and tagged links)</h2>
      <p className="mt-1 text-sm text-slate">
        Visitors who arrived through an ad (Meta adds its click ID) or a link with utm_ tags. Sign-ups are alert and early-access sign-ups; free trials started are counted separately.
      </p>
      <div className="mt-4">
        <Table head={["Campaign", "Ad", "Visitors", "Sign-ups", "Sign-up rate", "Trials started", "Spend", "Cost per sign-up"]}>
          {campaigns.map((c) => (
            <tr key={`${c.campaign}|${c.content}`}>
              <td className="px-4 py-2">
                <span className="block font-medium text-ink">{c.campaignName ?? c.campaign}</span>
                <span className="block text-xs text-slate">{c.campaignName ? `${c.campaign} · ` : ""}{c.sources.join(", ")}</span>
              </td>
              <td className="px-4 py-2">
                <span className="block text-ink">{c.adName ?? c.content}</span>
                {c.adName ? <span className="block text-xs text-slate">{c.content}</span> : null}
              </td>
              <td className="px-4 py-2 tabular-nums">{c.visitors}</td>
              <td className="px-4 py-2 tabular-nums" title={`${c.alerts} alert sign-ups, ${c.waitlist} early-access sign-ups`}>{c.alerts + c.waitlist}</td>
              <td className="px-4 py-2 tabular-nums">{rate(c.alerts + c.waitlist, c.visitors)}</td>
              <td className="px-4 py-2 tabular-nums">{c.trialClicks}</td>
              <td className="px-4 py-2 tabular-nums">{c.spend === null ? "—" : `${c.spend.toFixed(2)}`}</td>
              <td className="px-4 py-2 tabular-nums">{c.spend === null ? "—" : c.alerts + c.waitlist ? (c.spend / (c.alerts + c.waitlist)).toFixed(2) : c.spend > 0 ? "no sign-ups" : "—"}</td>
            </tr>
          ))}
          {campaigns.length === 0 ? <tr><td colSpan={8} className="px-4 py-3 text-slate">No visits from ads or tagged links in this period.</td></tr> : null}
        </Table>
        <p className="mt-2 text-sm text-slate">
          Best first: the lowest cost per sign-up, then the most sign-ups for their visitors. Facebook and Instagram visits from the same ad are one row.{" "}
          {adInsights.ok
            ? <>Names and spend ({adInsights.currency}) come from Meta for {period.title}.</>
            : adInsights.reason === "not-configured"
              ? <>To see the campaigns&apos; and ads&apos; names and their spend here, add META_ADS_TOKEN (a Meta token with the ads_read permission only) and META_AD_ACCOUNT_ID on Netlify.</>
              : <>Meta didn&apos;t send names and spend this time{adInsights.message ? ` (${adInsights.message})` : ""}.</>}
        </p>
      </div>

      <details className="mt-10 rounded-xl border border-rule bg-paper p-5">
        <summary className="cursor-pointer text-base font-semibold text-ink">Tools: billing self-check and Meta check</summary>
        {BILLING_LIVE ? (
          <div className="mt-4">
            <div className="mb-2 text-sm font-medium text-ink">Billing self-check</div>
            <BillingSelfCheck />
            <p className="mt-3 text-sm text-slate">{dailyJobSummary(dailyJob)}</p>
          </div>
        ) : null}
        <div className="mt-4">
          <div className="mb-2 text-sm font-medium text-ink">Meta (Facebook and Instagram ads) check</div>
          <MetaCheck />
          <MetaRecent />
        </div>
      </details>

      <h2 className="mt-10 text-xl font-semibold text-ink">Recent imports</h2>
      <div className="mt-4">
        <Table head={["Run", "Started", "Status", "New", "Updated", "Duplicates", "Problems"]}>
          {lastRuns.map((r) => (
            <tr key={r.id}>
              <td className="px-4 py-2"><Link href={`/admin/imports/${r.id}`} className="text-accent hover:underline">#{r.id}</Link> <span className="text-slate">{r.trigger}</span></td>
              <td className="px-4 py-2">{fmtDateTime(r.started_at)}</td>
              <td className="px-4 py-2"><StatusPill status={r.status} /></td>
              <td className="px-4 py-2 tabular-nums">{r.jobs_created}</td>
              <td className="px-4 py-2 tabular-nums">{r.jobs_updated}</td>
              <td className="px-4 py-2 tabular-nums">{r.duplicates}</td>
              <td className="px-4 py-2 tabular-nums">{r.feeds_failed + r.items_failed}</td>
            </tr>
          ))}
          {lastRuns.length === 0 ? <tr><td colSpan={7} className="px-4 py-3 text-slate">No imports yet</td></tr> : null}
        </Table>
      </div>
    </AdminShell>
  );
}

const OPS_LABELS: Record<string, string> = {
  webhook: "Paddle webhook",
  ai: "AI services",
  sync: "Scheduled import",
  emails: "Scheduled emails",
};

const FLAG_LABELS: Record<string, string> = {
  trial_blocked: "Second free trial blocked",
  customer_mismatch: "Paddle customer's email doesn't match",
  customer_unverified: "Paddle customer not checked yet",
  duplicate_subscription: "Second subscription for one address",
  trial_unconfirmed: "Trial canceled: address never confirmed",
};

/** "Sun 29 Nov" from "2026-11-29". */
/**
 * Organic visitors over time as a line, with visitors from ads as a dashed line for comparison
 * (the same counts as the table's Organic and From ads columns). Plain SVG, drawn on the server.
 */
function VisitsLine({ points }: { points: { label: string; organic: number; ads: number }[] }) {
  if (!points.length) return null;
  // T leaves room for the number above the highest point.
  const W = 720, H = 180, L = 28, R = 8, T = 22, B = 24;
  const showDots = points.length <= 40;
  // An even top, so the middle grid line is a whole number too.
  const high = Math.max(2, ...points.map((p) => Math.max(p.organic, p.ads)));
  const top = high % 2 ? high + 1 : high;
  const x = (i: number) => L + (points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const line = (k: "organic" | "ads") => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join("");
  const ticks = [0, Math.round(points.length / 2) - 1, points.length - 1].filter((v, i, a) => v >= 0 && a.indexOf(v) === i);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-auto w-full" role="img" aria-label={`Organic visitors: ${points.map((p) => `${p.label} ${p.organic}`).join(", ")}`}>
      {[0, top / 2, top].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="currentColor" className="text-rule" strokeWidth="1" />
          <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="currentColor" className="text-slate">{v}</text>
        </g>
      ))}
      <path d={line("ads")} fill="none" stroke="#e05a47" strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" />
      <path d={line("organic")} fill="none" stroke="var(--brand)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => (
        <circle key={i} cx={x(i)} cy={y(p.organic)} r={showDots ? 3 : 0} fill="var(--brand)"><title>{`${p.label}: ${p.organic} organic, ${p.ads} from ads`}</title></circle>
      ))}
      {/* Each day's organic visitors above its point (left out on long ranges, where they would crowd). */}
      {showDots
        ? points.map((p, i) => (
            // Below the point in a dip, where the line comes down to it from both sides, unless that would reach the dates; above it elsewhere.
            <text key={`n${i}`} x={x(i)} y={y(p.organic) + (i > 0 && i < points.length - 1 && p.organic < points[i - 1].organic && p.organic <= points[i + 1].organic && y(p.organic) + 20 < H - B - 2 ? 17 : -8)} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="11" fontWeight="600" fill="var(--brand)" aria-hidden="true">{p.organic}</text>
          ))
        : null}
      {ticks.map((i) => (
        <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="11" fill="currentColor" className="text-slate">{points[i].label}</text>
      ))}
    </svg>
  );
}

/** ▲/▼ against the same length of time just before (nothing when both are zero). */
function Change({ now, before }: { now: number; before: number }) {
  if (!now && !before) return null;
  const up = now >= before;
  const text = before ? `${up ? "▲" : "▼"} ${Math.abs(Math.round(((now - before) / before) * 100))}%` : "▲ new";
  return (
    <span className={`ml-2 align-middle text-sm font-medium ${up ? "text-remote" : "text-[#9b1c1c]"}`} title={`${before} in the previous period of the same length`}>
      {text}
      <span className="sr-only"> compared with the previous period ({before})</span>
    </span>
  );
}

/** A day's visitors by country at a glance: flags with counts, most first; the rest summed up. */
function Countries({ list }: { list: [string, number][] | null }) {
  if (!list?.length) return <span className="text-slate">–</span>;
  const shown = list.slice(0, 4);
  const rest = list.slice(4).reduce((n, [, v]) => n + v, 0);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {shown.map(([cc, n]) => (
        <span key={cc} className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums" title={`${countryByCode(cc)?.name ?? cc}: ${n}`}>
          <Flag code={cc} /><span className="text-slate">{cc}</span> {n}
        </span>
      ))}
      {rest ? <span className="whitespace-nowrap text-slate">+{rest} more</span> : null}
    </span>
  );
}

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/** One line about the last successful daily run's billing safety checks (stored with its heartbeat). */
function dailyJobSummary(d: DailyJobStatus): string {
  if (!d.at) return "The daily job hasn't recorded a successful run yet.";
  const when = `Last successful daily job: ${fmtDateTime(d.at)}.`;
  const b = d.billing;
  if (!b) return when;
  if ("skipped" in b) return `${when} Billing safety checks skipped: ${b.skipped}`;
  return `${when} Billing safety: ${b.unconfirmed.canceled} unconfirmed trial(s) canceled (${b.unconfirmed.failed} failed), ${b.cancelRetries.canceled} earlier cancel(s) retried (${b.cancelRetries.failed} failed), ${b.customers.verified} customer(s) checked, ${b.customers.mismatch} mismatch(es), ${b.customers.unverified} still unchecked.${b.overdue ? ` Plans past their end without Paddle's cancel event: ${b.overdue.ended} ended here, ${b.overdue.running} still running in Paddle (their cancel date was updated), ${b.overdue.unchecked} not checked.` : ""}`;
}


/** Visitors and conversions per campaign (first touch: utm_* tags, or Meta's or Microsoft's click ID). */
async function campaignStats(range: ReturnType<typeof periodOf>["range"]): Promise<CampaignRow[]> {
  const keyExpr = (col: string) => sql`
    coalesce(nullif(${sql.unsafe(col)}->'campaign'->>'utm_source', ''), case when ${sql.unsafe(col)}->'campaign'->>'fbclid' is not null then 'meta (auto-tagged)' when ${sql.unsafe(col)}->'campaign'->>'msclkid' is not null then 'bing (auto-tagged)' end, 'unknown') as source,
    coalesce(nullif(${sql.unsafe(col)}->'campaign'->>'utm_campaign', ''), '—') as campaign,
    coalesce(nullif(${sql.unsafe(col)}->'campaign'->>'utm_content', ''), '—') as content`;
  const [visits, signups] = await Promise.all([
    sql<{ source: string; campaign: string; content: string; visitors: number }[]>`
      with landings as (
        select distinct on (visitor) visitor, created_at, ${keyExpr("props")}
        from events
        where type = 'pageview' and props ? 'campaign' and visitor is not null and ${range("created_at")}
        order by visitor, created_at
      )
      select l.source, l.campaign, l.content, count(*)::int as visitors
      from landings l group by 1, 2, 3`,
    sql<{ source: string; campaign: string; content: string; alerts: number; waitlist: number; trials: number }[]>`
      select ${keyExpr("props")},
             count(*) filter (where type = 'alert_signup')::int as alerts,
             count(*) filter (where type = 'waitlist_signup')::int as waitlist,
             count(*) filter (where type = 'trial_started')::int as trials
      from events
      where type in ('alert_signup', 'waitlist_signup', 'trial_started') and props ? 'campaign' and ${range("created_at")}
      group by 1, 2, 3`,
  ]);
  const map = new Map<string, CampaignRow>();
  const key = (r: { source: string; campaign: string; content: string }) => `${r.source}|${r.campaign}|${r.content}`;
  for (const v of visits) map.set(key(v), { source: v.source, campaign: v.campaign, content: v.content, visitors: v.visitors, trialClicks: 0, alerts: 0, waitlist: 0 });
  for (const s of signups) {
    const row = map.get(key(s)) ?? { source: s.source, campaign: s.campaign, content: s.content, visitors: 0, trialClicks: 0, alerts: 0, waitlist: 0 };
    row.alerts += s.alerts;
    row.waitlist += s.waitlist;
    row.trialClicks += s.trials;
    map.set(key(s), row);
  }
  return [...map.values()].sort((a, b) => b.visitors - a.visitors || b.alerts - a.alerts).slice(0, 30);
}

/** The newest events the server sent to Meta and whether Meta accepted them (meta_capi_log). */
async function MetaRecent() {
  const rows = await recentCapiEvents(8);
  return (
    <div className="mt-4 border-t border-rule pt-3 text-sm">
      <div className="mb-1 font-medium text-ink">Latest events sent from the server</div>
      {rows.length ? (
        <ul className="space-y-1">
          {rows.map((r, i) => (
            <li key={i} className="text-slate">
              {fmtDateTime(r.at)} · <span className="text-ink">{r.event}</span> ·{" "}
              {r.ok ? <span className="text-remote">accepted</span> : <span className="text-[#9b1c1c]">refused: {r.detail}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-slate">None recorded yet. Visits from people who allowed advertising cookies, sign-ups and trials appear here.</p>
      )}
    </div>
  );
}
