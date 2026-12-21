import siteConfig from "@site-config";
import { categoryName, formatDate, jobPath } from "@/lib/site";
import { countryByCode } from "@/config/countries";
import { Flag } from "@/components/flag";
import { sql } from "@/lib/db";
import { registerOwnerNetwork } from "@/lib/analytics";
import { isEmailConfigured } from "@/lib/email";
import { BILLING_LIVE, STRIPE_MODE } from "@/lib/billing/live";
import { checkMarkerKey } from "@/lib/billing/trial-markers";
import { pendingCancels, type PendingCancel } from "@/lib/billing/subscriptions";
import { readOpenOpsEvents, type OpsEvent } from "@/lib/ops-events";
import { vacancyBreakdown } from "@/lib/jobs";
import { DEEPSEEK_EMPTY, DEEPSEEK_LOW, netlifyStatus } from "@/lib/ai-credit";
import { metaAdInsights } from "@/lib/meta-ads";
import { withAdNames, type CampaignRow } from "@/lib/campaign-view";
import { DAILY_JOB_STALE_HOURS, dailyJobFresh, readDailyJob, type DailyJobStatus } from "@/lib/heartbeat";
import { describeSearch } from "@/lib/saved-searches";
import { resolveAllOpsEventsAction, resolveBillingFlagAction, resolveOpsEventAction, sendTestEmailAction } from "./actions";
import { DealtWithButton } from "@/components/dealt-with-button";
import { aiSpendStrict, NO_AI_SPEND } from "./ai-spend";
import { BillingSelfCheck } from "./billing-check";
import { attempt, attentionState, type CheckFailure } from "./checks";
import { staleFeeds, type StaleFeed } from "./feeds-health";
import { adTagged, adVisit, emailClicks, funnelFigures, money, monthlyRevenue, savedSearchSummary, searchInsights, share, zeroResultSearches, type Funnel } from "./insights";
import { MetaCheck } from "./meta-check";
import { recentCapiEvents } from "@/lib/meta-capi";
import { requireAdmin } from "./guard";
import { ADMIN_TZ, PERIODS, periodOf, type Range } from "./period";
import { planEmailProblems } from "./subscriber-list";
import { A, AdminShell, Card, columnMax, Fold, fmtDateTime, NumCell, olderThanHours, Stat, StatusPill, SyncNowForm, Table, tap, triggerWords, weekWords } from "./ui";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ days?: string; period?: string; email?: string; rows?: string }> };

type BillingFlag = { subscription_id: string; kind: string; customer_id: string | null; detail: string | null; updated_at: Date; email: string | null };
type LastDigest = { period_key: string; status: string; failed: number; sent: number; started_at: Date; message: string | null };

export default async function AdminHome({ searchParams }: Props) {
  await requireAdmin();
  // Today's connection is the owner's: other visits from it today aren't counted (the phone on the same Wi-Fi, too).
  await registerOwnerNetwork();
  const sp = await searchParams;
  const emailResult = typeof sp.email === "string" ? sp.email.slice(0, 200) : null;
  const period = periodOf(sp.period ?? sp.days);

  // Batches of about 6 queries: the connection pool has 6 connections (see src/lib/db.ts); a query beyond that waits its turn.
  const [[jobs], lastRuns, [feeds], [ev], daily] = await Promise.all([
    sql<{ active: number; closed: number; removed: number; new7: number; demo: number }[]>`
      select count(*) filter (where status = 'active')::int as active,
             count(*) filter (where status in ('expired', 'archived'))::int as closed,
             count(*) filter (where status = 'removed')::int as removed,
             count(*) filter (where status = 'active' and first_seen_at >= now() - interval '7 days')::int as new7,
             count(*) filter (where is_demo)::int as demo
      from jobs`,
    sql<{ id: number; status: string; trigger: string; started_at: Date; jobs_created: number; jobs_updated: number; duplicates: number; items_failed: number; feeds_failed: number; message: string | null }[]>`
      select id, status, trigger, started_at, jobs_created, jobs_updated, duplicates, items_failed, feeds_failed, message
      from sync_runs order by id desc limit 5`,
    sql<{ total: number; active: number; erroring: number }[]>`
      select count(*)::int as total, count(*) filter (where is_active)::int as active,
             count(*) filter (where is_active and last_status = 'error')::int as erroring from feeds`,
    sql<{ visitors: number; visitors_new: number; visitors_returning: number; pageviews: number; job_views: number; job_views_site: number; searches: number; apply: number; apply_email: number; book: number; partner: number; waitlist_signups: number; ads: number }[]>`
      select count(distinct visitor) filter (where type = 'pageview')::int as visitors,
             count(distinct visitor) filter (where type = 'pageview' and ${adVisit()})::int as ads,
             count(distinct visitor) filter (where type = 'pageview' and props->>'returning' = 'false')::int as visitors_new,
             count(distinct visitor) filter (where type = 'pageview' and props->>'returning' = 'true')::int as visitors_returning,
             count(*) filter (where type = 'pageview')::int as pageviews,
             count(*) filter (where type = 'job_view')::int as job_views,
             count(*) filter (where type = 'job_view' and coalesce(props->>'via', '') <> 'email')::int as job_views_site,
             count(*) filter (where type = 'search')::int as searches,
             count(*) filter (where type = 'apply_click')::int as apply,
             count(*) filter (where type = 'apply_click' and props->>'via' = 'email')::int as apply_email,
             count(*) filter (where type = 'book_click')::int as book,
             count(*) filter (where type = 'partner_click')::int as partner,
             count(*) filter (where type = 'waitlist_signup')::int as waitlist_signups
      from events where ${period.range("created_at")}`,
    // Day by day (hour by hour for today or yesterday), in the admin's time zone.
    sql<{ day: string; future: boolean; visitors: number; visitors_new: number; visitors_returning: number; organic: number; ads: number; countries: [string, number][] | null; pageviews: number; job_views: number; apply: number; book: number; partner: number; safetywing: number; wise: number; signups: number; trials: number; paid: number }[]>`
      with b as (
        select g as start, g + ${period.hourly ? sql`interval '1 hour'` : sql`interval '1 day'`} as stop
        from generate_series(${period.from}, ${period.hourly ? sql`${period.from} + interval '23 hours'` : sql`${period.until} - interval '1 second'`},
                             ${period.hourly ? sql`interval '1 hour'` : sql`interval '1 day'`}) g
      ),
      -- Each visitor once per day (or hour), with their country, and counted as from an ad when any of their page views then was.
      pv as (
        select b.start, e.visitor, max(e.props->>'country') as country, bool_or(${adVisit()}) as from_ad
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
             b.start > now() as future,
             count(distinct e.visitor) filter (where e.type = 'pageview')::int as visitors,
             count(distinct e.visitor) filter (where e.type = 'pageview' and e.props->>'returning' = 'false')::int as visitors_new,
             count(distinct e.visitor) filter (where e.type = 'pageview' and e.props->>'returning' = 'true')::int as visitors_returning,
             count(*) filter (where e.type = 'pageview')::int as pageviews,
             count(*) filter (where e.type = 'job_view')::int as job_views,
             count(*) filter (where e.type = 'apply_click')::int as apply,
             count(*) filter (where e.type = 'book_click')::int as book,
             count(*) filter (where e.type = 'partner_click')::int as partner,
             -- Each partner on its own line: the click's source starts with the partner's id (src/lib/partners.ts).
             count(*) filter (where e.type = 'partner_click' and e.props->>'source' like 'safetywing:%')::int as safetywing,
             count(*) filter (where e.type = 'partner_click' and e.props->>'source' like 'wise:%')::int as wise,
             count(*) filter (where e.type = 'alert_signup')::int as signups,
             count(*) filter (where e.type = 'trial_started')::int as trials,
             count(*) filter (where e.type = 'first_payment')::int as paid,
             coalesce(max(src.organic), 0)::int as organic,
             coalesce(max(src.ads), 0)::int as ads,
             cc.countries
      from b left join events e on e.created_at >= b.start and e.created_at < b.stop
             left join src on src.start = b.start
             left join cc on cc.start = b.start
      group by b.start, cc.countries order by b.start`,
  ]);
  // funnelFigures runs two queries itself.
  const [funnel, topCats, topOrgs, topJobs, referrers] = await Promise.all([
    funnelFigures(period),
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
    sql<{ id: number; slug: string; title: string; applies: number }[]>`
      select j.id::int as id, j.slug, j.title, count(*)::int as applies from events e join jobs j on j.id = e.job_id
      where e.type = 'apply_click' and ${period.range("e.created_at")}
      group by j.id, j.slug, j.title order by applies desc limit 8`,
    sql<{ referrer: string; visitors: number }[]>`
      select referrer, count(distinct visitor)::int as visitors from events
      where type = 'pageview' and referrer is not null and ${period.range("created_at")}
      group by referrer order by visitors desc limit 10`,
  ]);
  const [countries, searches, noResults, mailClicks] = await Promise.all([
    // Visitors by country (recorded from 29 November 2026: the host's geolocation, two-letter code only).
    // Organic and from ads: each visitor once per country, from an ad when any of their page views was (adVisit).
    sql<{ cc: string | null; visitors: number; organic: number; ads: number; returning: number; job_views: number; applies: number }[]>`
      with v as (
        select props->>'country' as cc, visitor, bool_or(${adVisit()}) as from_ad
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
    searchInsights(period.range),
    zeroResultSearches(period.range),
    emailClicks(period.range),
  ]);

  // campaignStats runs two queries itself. The previous window of the same length rides along, for the comparison arrows.
  const [campaignVisits, adInsights, [prev], saved] = await Promise.all([
    campaignStats(period.range),
    metaAdInsights(period.sinceDate, period.untilDate),
    sql<{ visitors: number; ads: number; apply: number; apply_email: number; alert_signups: number }[]>`
      select count(distinct visitor) filter (where type = 'pageview')::int as visitors,
             count(distinct visitor) filter (where type = 'pageview' and ${adVisit()})::int as ads,
             count(*) filter (where type = 'apply_click')::int as apply,
             count(*) filter (where type = 'apply_click' and props->>'via' = 'email')::int as apply_email,
             count(*) filter (where type = 'alert_signup')::int as alert_signups
      from events where ${period.prevRange("created_at")}`,
    savedSearchSummary(describeSearch),
  ]);
  const campaigns = withAdNames(campaignVisits, adInsights);
  const [[ct], [adConfirmed], planChoices, [adTrials], [waitlist]] = await Promise.all([
    // Concept test: each ad visitor (adVisit, the same test as every "from ads" count on this page) counted once,
    // "converted" if that same visitor later joined early access the same day (the visitor code changes daily).
    sql<{ visitors: number; converted: number }[]>`
      with landings as (
        select distinct on (visitor) visitor, created_at from events
        where type = 'pageview' and visitor is not null
          and ${adVisit()}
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
        and ${adTagged("attribution")}`,
    sql<{ plan: string; n: number }[]>`
      select props->>'plan' as plan, count(*)::int as n from events where type = 'plan_choice' group by 1`,
    // Concept test once billing is live: trials started by people whose first visit carried an ad click ID or a paid
    // tag (the subscriber's first-touch campaign is stored on the trial_started event; no referring site is).
    sql<{ n: number }[]>`
      select count(*)::int as n from events
      where type = 'trial_started'
        and ${adTagged("props->'campaign'")}`,
    sql<{ confirmed: number; pending: number }[]>`
      select count(*) filter (where status = 'confirmed' and premium_waitlist)::int as confirmed,
             count(*) filter (where status = 'pending' and premium_waitlist)::int as pending
      from subscribers`,
  ]);

  // ── The safety checks. Each goes through `attempt`: one that can't be run is listed as "Couldn't check",
  // and the green all-clear is shown only when every one of them ran and found nothing. ──
  const failures: CheckFailure[] = [];
  // Subscriptions the webhook held back or couldn't fully check (see db/migrations/010_billing_integrity.sql).
  // A cancel the daily job still retries shows "Cancel still pending" instead of "Mark dealt with",
  // and stays listed even if it was marked dealt with before.
  const pending = await attempt(failures, "cancellations still waiting in Stripe", () => pendingCancels({ limit: 50 }), [] as PendingCancel[]);
  const pendingKeys = new Set(pending.map((p) => `${p.subscription_id}|${p.kind}`));
  const [flags, opsEvents, markerKey, dailyJob, stale, lastDigest] = await Promise.all([
    attempt(failures, "billing flags", () => sql<BillingFlag[]>`
      select f.subscription_id, f.kind, f.customer_id, f.detail, f.updated_at, s.email
      from billing_flags f left join subscribers s on s.id = f.subscriber_id
      where f.resolved_at is null or f.subscription_id || '|' || f.kind = any(${[...pendingKeys]}::text[])
      order by f.updated_at desc limit 20`, [] as BillingFlag[]),
    // Unexpected errors from the webhook and the scheduled jobs.
    attempt(failures, "errors recorded by the payment webhook and the scheduled jobs", () => readOpenOpsEvents(), [] as OpsEvent[]),
    // Whether the scheduled jobs use the same trial-marker secret as this site (see src/lib/billing/trial-markers.ts).
    attempt(failures, "the one-free-trial secret", () => checkMarkerKey(), { status: "unknown" as const }),
    // The daily job's heartbeat (src/lib/heartbeat.ts): stored at the end of each successful run.
    attempt(failures, "the daily job's last run", () => readDailyJob(), null as DailyJobStatus | null),
    // Feeds that read fine but are empty or have brought nothing new for too long (./feeds-health.ts).
    attempt(failures, "feeds that have gone quiet", () => staleFeeds(), [] as StaleFeed[]),
    attempt(failures, "the last weekly email", () => sql<LastDigest[]>`
      select period_key, status, failed, sent, started_at, message from digests order by id desc limit 1`, [] as LastDigest[]),
  ]);
  const [ai, netlify, vac, emailProblems] = await Promise.all([
    // The paid AI services: this month's Claude spend against the budget, and DeepSeek's balance. Read so that a
    // failure shows (./ai-spend.ts): zeros from a failed read would hide a budget that has run out.
    attempt(failures, "this month's AI spend", () => aiSpendStrict(), NO_AI_SPEND()),
    // Netlify credits spent on deploys this billing period (the balance itself isn't readable from Netlify).
    netlifyStatus(),
    // The number visitors see, and why the other active rows aren't listed (src/lib/jobs.ts).
    vacancyBreakdown(),
    // People on a plan whose address bounced or reported our email as spam (the Resend webhook; migration 055).
    attempt(failures, "plans whose emails no longer arrive", () => planEmailProblems(), 0),
  ]);
  if (netlify.deploys === null) failures.push({ what: "this month's Netlify deploys", error: "the count couldn't be read" });
  // "unknown": the scheduled clean-up hasn't stored its secret's fingerprint yet, so the two can't be compared.
  if (markerKey.status === "unknown") failures.push({ what: "whether the scheduled jobs and the site share the one-free-trial secret", error: "the scheduled clean-up hasn't run since this was added" });

  const now = funnel.now;
  const revenue = monthlyRevenue(now);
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
  const link = "underline";
  // Money first: a payment that failed, then emails that didn't go out.
  if (now.overdue) {
    warnings.push(<>{now.overdue} {now.overdue === 1 ? "plan has" : "plans have"} a failed or paused payment. <A href="/admin/subscribers?plan=overdue#list" className={link}>See who</A>; Stripe shows why, and retries a failed card itself.</>);
  }
  if (emailProblems) {
    warnings.push(<>{emailProblems} {emailProblems === 1 ? "person on a plan has" : "people on a plan have"} an address that bounced or reported our email as spam, so their alerts no longer arrive. <A href="/admin/subscribers?status=problem#list" className={link}>See who</A>, and write to them another way or cancel the plan.</>);
  }
  const digest = lastDigest[0];
  if (digest && (digest.status === "failed" || digest.failed > 0)) {
    warnings.push(<>The free weekly email for the {weekWords(digest.period_key)} {digest.failed ? <>didn&apos;t reach {digest.failed} {digest.failed === 1 ? "subscriber" : "subscribers"} ({digest.sent} sent)</> : <>failed</>}{digest.message ? <>: {digest.message.slice(0, 160)}</> : null}. <A href="/admin/subscribers#weekly" className={link}>See the weekly emails</A>; the next daily run tries those again.</>);
  } else if (digest && digest.status === "running" && olderThanHours(digest.started_at, 3)) {
    warnings.push(<>The free weekly email for the {weekWords(digest.period_key)} started {fmtDateTime(digest.started_at)} and hasn&apos;t finished. <A href="/admin/subscribers#weekly" className={link}>See the weekly emails</A>.</>);
  }
  // AI credit: amber when close, red (the "Errors to look at" list) once a service has refused for lack of credit.
  const usd = (x: number) => money(x, "USD");
  if (ai.claudeMonthUsd >= ai.budget) {
    warnings.push(<>Claude (CV matching): this month has cost {usd(ai.claudeMonthUsd)}, the whole {usd(ai.budget)} budget, so CV matching has stopped until next month. To let it go on, raise the budget (see &quot;Paid services&quot; below) and check your credit in the Claude Console.</>);
  } else if (ai.claudeMonthUsd >= ai.budget * 0.8) {
    warnings.push(<>Claude (CV matching): this month has cost {usd(ai.claudeMonthUsd)}, {Math.round((ai.claudeMonthUsd / ai.budget) * 100)}% of the {usd(ai.budget)} budget. CV matching stops for the month when the budget is reached (see &quot;Paid services&quot; below).</>);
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
  if (feeds.active === 0) warnings.push(<>No active feeds. <A href="/admin/feeds" className={link}>Add your Inoreader feed</A>.</>);
  if (feeds.erroring) warnings.push(<>{feeds.erroring} {feeds.erroring === 1 ? "feed" : "feeds"} couldn&apos;t be read at the last import. <A href="/admin/feeds" className={link}>Check feeds</A>.</>);
  if (stale.length) {
    warnings.push(
      <>
        {stale.length} {stale.length === 1 ? "feed reads without an error but has gone quiet" : "feeds read without an error but have gone quiet"}:{" "}
        {stale.slice(0, 8).map((f, i) => <span key={f.id}>{i ? "; " : ""}<strong className="font-medium">{f.name}</strong> — {f.text}</span>)}
        {stale.length > 8 ? `; and ${stale.length - 8} more` : ""}. <A href="/admin/feeds" className={link}>Check feeds</A>: the folder may be empty in Inoreader, or its sources may have stopped.
      </>,
    );
  }
  if (!lastOk) warnings.push(<>No successful import yet. Use &quot;Import now&quot; to run the first one.</>);
  // Imports that run but fail on a feed say so (the feed warning above); otherwise the schedule itself may have stopped.
  else if (olderThanHours(lastOk.started_at, 8)) warnings.push(feeds.erroring
    ? <>No import has succeeded for over 8 hours. Fix the feed problem above first (no new vacancies arrive until then); if it persists, also check that the scheduled sync (GitHub Actions) is running.</>
    : <>The last successful import was over 8 hours ago. Check that the scheduled sync (GitHub Actions) is running.</>);
  if (dailyJob && !dailyJobFresh(dailyJob.at)) {
    warnings.push(dailyJob.at
      ? <>The daily job (emails and billing safety checks) last finished successfully {fmtDateTime(dailyJob.at)}, over {DAILY_JOB_STALE_HOURS} hours ago. Check the &quot;Scheduled jobs&quot; workflow in GitHub Actions: unconfirmed trials aren&apos;t canceled while it is stopped.</>
      : <>The daily job (emails and billing safety checks) hasn&apos;t recorded a successful run yet. Check the &quot;Scheduled jobs&quot; workflow in GitHub Actions.</>);
  }
  const billingRun = dailyJob?.billing && !("skipped" in dailyJob.billing) ? dailyJob.billing : null;
  if (billingRun && (billingRun.unconfirmed.failed || billingRun.cancelRetries.failed || billingRun.customers.mismatch)) {
    warnings.push(<>The last daily billing check had problems: {billingRun.unconfirmed.failed + billingRun.cancelRetries.failed} cancel(s) failed, {billingRun.customers.mismatch} customer mismatch(es). Open &quot;Tools&quot; at the bottom of this page for details.</>);
  }
  // What to do first, in plain words; the setting's own name follows in brackets, for where it has to be typed.
  if (!isEmailConfigured()) warnings.push(<>The site can&apos;t send email: sign-ups are saved, but no confirmation or alert emails go out. Add the email service&apos;s key to the site&apos;s settings on Netlify (RESEND_API_KEY).</>);
  if (!process.env.CRON_SECRET) warnings.push(<>The password the scheduled jobs use to call the site isn&apos;t set, so the site refuses those calls. Add it to the site&apos;s settings on Netlify (CRON_SECRET), with the same value as in GitHub.</>);
  if (markerKey.status === "missing") {
    warnings.push(<>The site has no secret for remembering who already had a free trial, so the one-free-trial rule can&apos;t be checked. Set one on Netlify and the same value in GitHub (ANALYTICS_SALT, or CRON_SECRET).</>);
  } else if (markerKey.status === "mismatch") {
    warnings.push(<>The scheduled jobs (GitHub) and this site (Netlify) use different secrets for remembering who already had a free trial (last seen {fmtDateTime(markerKey.storedAt)}), so a deleted address could start a second free trial. Use exactly the same value in both places (ANALYTICS_SALT, or CRON_SECRET).</>);
  }
  if (jobs.demo) warnings.push(<>{jobs.demo} demo listings are in the database. Remove them before launch (a developer runs <code>npm run demo:clear</code>).</>);
  const attention = attentionState({ warnings: warnings.length, errors: opsEvents.length, flags: flags.length }, failures);
  // One total for the box: the warnings above, the recorded errors and the payments to check.
  const attentionCount = warnings.length + opsEvents.length + flags.length;

  // Newest first; hours with no activity are left out. Only the last 7 rows unless asked for all.
  const dayRows = [...daily].reverse().filter((d) => !period.hourly || d.pageviews + d.job_views + d.apply + d.book + d.partner + d.signups + d.trials + d.paid > 0);
  // Each table's numbers in column order, and each column's largest value, for the shading (NumCell).
  const dayCells = (d: (typeof daily)[number]) => [d.visitors, d.visitors_new, d.visitors_returning, d.organic, d.ads, d.pageviews, d.job_views, d.apply, d.book, d.partner, d.signups, d.trials, d.paid];
  const dayMax = columnMax(dayRows, dayCells);
  const countryCells = (c: (typeof countries)[number]) => [c.visitors, c.organic, c.ads, c.returning, c.job_views, c.applies];
  const countryMax = columnMax(countries, countryCells);
  const catMax = columnMax(topCats, (c) => [c.views, c.applies]);
  const orgMax = columnMax(topOrgs, (o) => [o.views, o.applies]);
  const timeLabel = (d: { day: string }) => (period.hourly ? d.day : dayLabel(d.day));
  const showAllDays = sp.rows === "all";
  const rate = share;
  const oneDay = period.days === 1;
  const spendUnit = adInsights.ok ? ` (${adInsights.currency})` : "";

  return (
    <AdminShell
      title="Overview"
      active="/admin"
      actions={
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <form action={sendTestEmailAction}>
            <button className="rounded-lg border border-rule px-4 py-2 text-sm font-semibold text-ink hover:bg-mist max-sm:min-h-11">Send test email</button>
          </form>
          <SyncNowForm />
        </div>
      }
    >
      {emailResult ? (
        <Card className={`mb-6 ${emailResult.startsWith("sent") ? "bg-remote-bg" : "border-[#f0d9b5] bg-signal-bg"}`}>
          <p className="text-sm text-ink">Test email {emailResult}</p>
        </Card>
      ) : null}
      {attentionCount || failures.length ? (
        // One box for everything that needs the owner: the warnings, the recorded errors and the payments to check.
        <Card className="mb-6 border-[#f0d9b5] bg-signal-bg max-sm:p-4">
          {attentionCount ? <h2 className="mb-2 text-sm font-semibold text-ink">Needs attention ({attentionCount})</h2> : null}
          {warnings.length ? <ul className="list-disc space-y-1 pl-5 text-sm text-ink">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul> : null}
          {opsEvents.length ? (
            <div className={warnings.length ? "mt-4" : ""}>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
                <h3 className="text-sm font-semibold text-ink">Errors to look at ({opsEvents.length})</h3>
                {opsEvents.length > 1 ? (
                  <form action={resolveAllOpsEventsAction}>
                    <input type="hidden" name="ids" value={opsEvents.map((o) => o.id).join(",")} />
                    <DealtWithButton className={DEALT_WITH} label="Mark all dealt with" />
                  </form>
                ) : null}
              </div>
              <Table stack head={["Last seen", "Where", "What happened", "Times", ""]}>
                {opsEvents.map((o) => (
                  <tr key={o.id}>
                    <td data-label="Last seen" className="px-4 py-2 whitespace-nowrap">{fmtDateTime(o.last_at)}</td>
                    <td data-label="Where" className="px-4 py-2">{OPS_LABELS[o.source] ?? o.source}</td>
                    <td data-label="What happened" className="px-4 py-2">{o.message}</td>
                    <td data-label="Times" className="px-4 py-2">{o.count}{o.count > 1 ? <span className="text-slate">, since {fmtDateTime(o.first_at)}</span> : null}</td>
                    <td className="px-4 py-2">
                      <form action={resolveOpsEventAction}>
                        <input type="hidden" name="id" value={o.id} />
                        <DealtWithButton className={DEALT_WITH} />
                      </form>
                    </td>
                  </tr>
                ))}
              </Table>
            </div>
          ) : null}
          {flags.length ? (
            <div className={warnings.length || opsEvents.length ? "mt-4" : ""}>
              <h3 className="mb-2 text-sm font-semibold text-ink">Payments to check ({flags.length})</h3>
              <Table stack head={["When", "What", "Subscriber", "Stripe subscription", "Details", ""]}>
                {flags.map((f) => (
                  <tr key={`${f.subscription_id}|${f.kind}`}>
                    <td data-label="When" className="px-4 py-2 whitespace-nowrap">{fmtDateTime(f.updated_at)}</td>
                    <td data-label="What" className="px-4 py-2">{FLAG_LABELS[f.kind] ?? f.kind}</td>
                    <td data-label="Subscriber" className="px-4 py-2">{f.email ?? "—"}</td>
                    <td data-label="Stripe subscription" className="px-4 py-2 font-mono text-xs">{f.subscription_id}{f.customer_id ? <><br />{f.customer_id}</> : null}</td>
                    <td data-label={f.detail ? "Details" : undefined} className="px-4 py-2">{f.detail}</td>
                    <td className="px-4 py-2">
                      {pendingKeys.has(`${f.subscription_id}|${f.kind}`) ? (
                        <span className="whitespace-nowrap text-slate">Cancel still pending</span>
                      ) : (
                        <form action={resolveBillingFlagAction}>
                          <input type="hidden" name="subscription_id" value={f.subscription_id} />
                          <input type="hidden" name="kind" value={f.kind} />
                          <DealtWithButton className={DEALT_WITH} />
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            </div>
          ) : null}
          {failures.length ? (
            <div className={`text-sm text-ink ${attentionCount ? "mt-4 border-t border-[#f0d9b5] pt-3" : ""}`} role="status">
              <p>
                <span className="font-semibold">Couldn&apos;t check:</span> {failures.map((f) => f.what).join("; ")}.
                {" "}So this page can&apos;t say that all is well. Reload it in a minute; if this stays, ask a developer to look.
              </p>
              <p className="mt-1 text-xs text-slate">For the developer: {failures.map((f) => `${f.what}: ${f.error}`).join("; ")}.</p>
            </div>
          ) : null}
        </Card>
      ) : attention === "clear" ? (
        <Card className="mb-6 bg-remote-bg">
          <p className="text-sm font-medium text-remote">Nothing needs attention: no warnings, no errors, no payments to check. Every check ran.</p>
        </Card>
      ) : null}

      <h2 className="text-xl font-semibold text-ink">Now</h2>
      <p className="mt-1 text-sm text-slate">How things stand at this moment, whatever period is chosen below. Paid plans: {BILLING_LIVE ? `Stripe (${STRIPE_MODE} mode)` : "payments not switched on"}.</p>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat label="Alert subscribers" value={now.subscribers} hint={`confirmed; ${now.pending} more awaiting confirmation; ${now.unsubscribed} unsubscribed (an unsubscribed address is deleted after 30 days)`} />
        <Stat label="In free trial" value={now.trialing} hint="card on file, not charged yet" />
        <Stat
          className="max-sm:col-span-2"
          label="Paying"
          value={now.paying}
          hint={`${now.payingMonth} monthly, ${now.payingQuarter} on 3 months${now.payingUnknown ? ` (${now.payingUnknown} with unknown interval, counted as monthly)` : ""}${now.ending ? `; ${now.ending} plan${now.ending === 1 ? "" : "s"} (trials included) set to end` : ""}${now.overdue ? `; ${now.overdue} more with a failed or paused payment` : ""}${now.gifted ? `; plus ${now.gifted} free (given by you)` : ""}. ${now.endedAllTime} ${now.endedAllTime === 1 ? "plan has" : "plans have"} been canceled in all, trials included`}
        />
        <Stat
          className="max-sm:col-span-2"
          label="Income per month from paid plans"
          value={money(revenue.mrr, revenue.currency)}
          hint={`in US dollars, from the ${now.paying} paying ${now.paying === 1 ? "plan" : "plans"}: the monthly price, and a third of the 3-month price; before Stripe's fees and tax${revenue.ifTrialsConvert ? `. ${money(revenue.ifTrialsConvert, revenue.currency)} more if today's trials all become paid` : ""}`}
        />
        <Stat label="Trials that became paid" value={share(funnel.trialOutcome.paid, funnel.trialOutcome.finished)} hint={trialOutcomeWords(funnel)} />
        <Stat label="Paid plans lost, last 30 days" value={share(funnel.churn30.lost, funnel.churn30.base)} hint={churnWords(funnel)} />
        <Stat label="Listed vacancies" value={vac.listed} hint={`As on the site. ${vac.active} open in all: ${[vac.duplicates ? `${vac.duplicates} duplicate copies` : "", vac.held ? `${vac.held} waiting for details` : "", vac.pastDeadline ? `${vac.pastDeadline} past the closing date (closed at the next import)` : ""].filter(Boolean).join(", ") || "all listed"}. ${jobs.new7} new this week; ${jobs.closed} closed; ${jobs.removed} removed.`} />
        <Stat label="Feeds" value={`${feeds.active} of ${feeds.total}`} hint={`switched on. ${lastOk ? `Last import ${fmtDateTime(lastOk.started_at)}` : "Never imported"}`} />
      </div>

      <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-ink">{period.when[0].toUpperCase() + period.when.slice(1)}</h2>
        <div className="flex flex-wrap gap-1 text-sm" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <A key={p.key} href={`/admin?period=${p.key}`} aria-current={p.key === period.key ? "true" : undefined} className={`rounded-md px-3 py-1 ${tap} ${p.key === period.key ? "bg-brand text-white" : "text-slate hover:bg-paper"}`}>{p.label}</A>
          ))}
        </div>
      </div>
      <FunnelRow funnel={funnel} when={period.when} oneDay={oneDay} signupsBefore={prev.alert_signups} visitsBefore={prev.visitors} visits={{ fresh: ev.visitors_new, returning: ev.visitors_returning }} />

      <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat label={oneDay ? "Visitors not from ads" : "Visits not from ads"} value={<>{ev.visitors - ev.ads}<Change now={ev.visitors - ev.ads} before={prev.visitors - prev.ads} /></>} hint={`search engines, direct visits, other sites; ${ev.ads} more came from ads. ▲▼ compare with the ${oneDay ? "day" : `${period.days} days`} before`} />
        <Stat label="Page views" value={ev.pageviews} hint="every page a person opened" />
        <Stat label="Apply clicks" value={<>{ev.apply}<Change now={ev.apply} before={prev.apply} /></>} hint={`${ev.apply_email} of them from emails; on the site, ${rate(ev.apply - ev.apply_email, ev.job_views_site)} of job views led to one`} />
        <Stat label="Job views" value={ev.job_views} hint={`${ev.searches} searches`} />
      </div>

      <Card className="mt-4 max-sm:p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-sm text-slate">{period.hourly ? "Visitors not from ads, by hour" : "Visitors not from ads, by day"}</div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate">
            <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-brand" />Not from ads ({ev.visitors - ev.ads} in all)</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-0 w-5 border-t-2 border-dashed border-[#e05a47]" />From ads ({ev.ads} in all)</span>
          </div>
        </div>
        <VisitsLine points={daily.map((d) => ({ label: period.hourly ? d.day : dayLabel(d.day), organic: d.organic, ads: d.ads, future: d.future }))} />
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <TimeChart
          title={period.hourly ? "Sign-ups, by hour" : "Sign-ups, by day"}
          labels={daily.map(timeLabel)}
          future={daily.map((d) => d.future)}
          series={[
            { name: "Free sign-ups (alerts)", color: "var(--brand)", values: daily.map((d) => d.signups) },
            { name: "Paid-plan trials started", color: "#E8A825", values: daily.map((d) => d.trials), dashed: true },
            { name: "First payments", color: "#1f8a4c", values: daily.map((d) => d.paid) },
          ]}
        />
        <TimeChart
          title={period.hourly ? "Book and partner clicks, by hour" : "Book and partner clicks, by day"}
          labels={daily.map(timeLabel)}
          future={daily.map((d) => d.future)}
          series={[
            { name: "EPSO book clicks", color: "var(--brand)", values: daily.map((d) => d.book) },
            { name: "SafetyWing clicks", color: "#e05a47", values: daily.map((d) => d.safetywing), dashed: true },
            { name: "Wise clicks", color: "#1f8a4c", values: daily.map((d) => d.wise) },
          ]}
        />
      </div>

      <Fold title={period.hourly ? "Hour by hour" : "Day by day"}>
        <Table head={[period.hourly ? "Hour" : "Day", "Visitors", "Countries", "New", "Returning", "Not from ads", "From ads", "Page views", "Job views", "Apply clicks", "Book clicks", "Partner clicks", "Alert sign-ups", "Trials", "First payments"]}>
          {(showAllDays ? dayRows : dayRows.slice(0, 7)).map((d) => (
            <tr key={d.day}>
              <td className="px-4 py-2 whitespace-nowrap">{period.hourly ? d.day : dayLabel(d.day)}</td>
              <NumCell n={d.visitors} max={dayMax[0]} />
              <td className="px-4 py-2"><Countries list={d.countries} /></td>
              {dayCells(d).slice(1).map((n, i) => <NumCell key={i} n={n} max={dayMax[i + 1]} goal={i >= 6} />)}
            </tr>
          ))}
          {daily.every((d) => d.pageviews === 0) ? <tr><td colSpan={15} className="px-4 py-3 text-slate">No visits in this period</td></tr> : null}
        </Table>
        {!showAllDays && dayRows.length > 7 ? (
          <A href={`/admin?period=${period.key}&rows=all`} className={`mt-2 inline-block text-sm font-medium text-accent hover:underline ${tap}`}>
            Show all {dayRows.length} {period.hourly ? "hours" : "days"}
          </A>
        ) : null}
        <p className="mt-2 text-sm text-slate">
          Days run from midnight to midnight Vietnam time (UTC+7). New and returning: whether the browser had visited on an earlier
          day (counted from 29 November 2026; browsers whose storage is off or blocked are in neither). Not from ads: search engines,
          direct visits and other sites. {AD_MEANING} Your own visits aren&apos;t counted from any browser where you
          have opened this admin page in the last year; to leave out another device, such as your phone, open the admin page on it once.
          Visits from the internet connection you open this page on are also left out for the rest of that day, including other people on the same Wi-Fi.
          Page views, job views and searches count once the visitor uses the page (moves the mouse, scrolls, touches the screen, clicks
          or types), so automated browsers that only load pages aren&apos;t counted; from 21 December 2026 figures are a little lower than
          before for that reason (also visitors who leave without touching the page, and ad visits compared with Meta&apos;s and Microsoft&apos;s
          own counts). Visits on 6–8 and 20 December 2026 that looked automated (in the United States, new, with no referring site, ad
          or email link, and only page and job views) were taken out.
        </p>
      </Fold>

      <Fold title="Visitors by country">
        <Table head={["Country", "Visitors", "Not from ads", "From ads", "Returning", "Job views", "Apply clicks"]}>
          {countries.map((c) => (
            <tr key={c.cc ?? "unknown"}>
              <td className="px-4 py-2">{c.cc ? <span className="inline-flex items-center gap-2"><Flag code={c.cc} />{countryByCode(c.cc)?.name ?? c.cc}</span> : <span className="text-slate">Not known</span>}</td>
              {countryCells(c).map((n, i) => <NumCell key={i} n={n} max={countryMax[i]} goal={i === 5} />)}
            </tr>
          ))}
          {countries.length === 0 ? <tr><td colSpan={7} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
        </Table>
        <p className="mt-2 text-sm text-slate">The 20 countries with the most visitors. Countries are recorded from 29 November 2026; earlier visits show as &quot;Not known&quot;.</p>
      </Fold>

      <Fold title="What visitors look at">
        <div className="grid min-w-0 gap-6 lg:grid-cols-2">
          <Table head={["Category", "Job views", "Apply clicks"]}>
            {topCats.map((c) => <tr key={c.category}><td className="px-4 py-2">{categoryName(c.category)}</td><NumCell n={c.views} max={catMax[0]} /><NumCell n={c.applies} max={catMax[1]} goal /></tr>)}
            {topCats.length === 0 ? <tr><td colSpan={3} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
          </Table>
          <Table head={["Organization", "Job views", "Apply clicks"]}>
            {topOrgs.map((o) => <tr key={o.name}><td className="px-4 py-2">{o.name}</td><NumCell n={o.views} max={orgMax[0]} /><NumCell n={o.applies} max={orgMax[1]} goal /></tr>)}
            {topOrgs.length === 0 ? <tr><td colSpan={3} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
          </Table>
          <Table head={["Most-applied jobs", "Apply clicks"]}>
            {topJobs.map((j) => (
              <tr key={j.id}>
                <td className="px-4 py-2"><A href={jobPath(j)} className="text-accent hover:underline">{j.title}</A></td>
                <td className="px-4 py-2 tabular-nums">{j.applies}</td>
              </tr>
            ))}
            {topJobs.length === 0 ? <tr><td colSpan={2} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
          </Table>
          <Table head={["Referring site", "Visitors"]}>
            {referrers.map((r) => <tr key={r.referrer}><td className="px-4 py-2">{r.referrer}</td><td className="px-4 py-2 tabular-nums">{r.visitors}</td></tr>)}
            {referrers.length === 0 ? <tr><td colSpan={2} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
          </Table>
        </div>
      </Fold>

      <Fold title="Searches" hint="What visitors type and filter by on the site, and what subscribers asked to be emailed about. A search is counted when someone uses the keyword box or a filter.">
        {/* min-w-0: a grid cell is otherwise as wide as its table, which pushed the whole page sideways on a phone. */}
        <div className="grid min-w-0 gap-6 lg:grid-cols-2">
          <div className="min-w-0 lg:col-span-2">
            <Table head={["Searches that found nothing", "Filters", "Searches", "Last"]}>
              {noResults.map((z, i) => (
                <tr key={i} className="align-top">
                  <td className="px-4 py-2">{z.q ? `“${z.q}”` : <span className="text-slate">no keywords</span>}</td>
                  <td className="px-4 py-2 text-slate">{z.filters.length ? z.filters.join(" · ") : "—"}</td>
                  <td className="px-4 py-2 tabular-nums">{z.n}</td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate">{fmtDateTime(z.lastAt)}</td>
                </tr>
              ))}
              {noResults.length === 0 ? <tr><td colSpan={4} className="px-4 py-3 text-slate">No search came back empty in this period.</td></tr> : null}
            </Table>
            <p className="mt-2 text-sm text-slate">Vacancies visitors wanted and the site didn&apos;t have, or words the search didn&apos;t understand: the most repeated first. {filtersSinceWords(searches.allFiltersSince)}</p>
          </div>
          <div className="min-w-0">
            <Table head={["Top keyword searches", "Searches", "Found nothing"]}>
              {searches.keywords.map((s) => <tr key={s.q}><td className="px-4 py-2">{s.q}</td><td className="px-4 py-2 tabular-nums">{s.n}</td><td className="px-4 py-2 tabular-nums">{s.empty || ""}</td></tr>)}
              {searches.keywords.length === 0 ? <tr><td colSpan={3} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
            </Table>
          </div>
          <div className="min-w-0">
            <Table head={["Most-used filters", "Searches"]}>
              {searches.filters.map((f) => <tr key={`${f.kind}|${f.value}`}><td className="px-4 py-2"><span className="text-slate">{f.label}:</span> {f.value}</td><td className="px-4 py-2 tabular-nums">{f.n}</td></tr>)}
              {searches.filters.length === 0 ? <tr><td colSpan={2} className="px-4 py-3 text-slate">No data yet</td></tr> : null}
            </Table>
            <p className="mt-2 text-sm text-slate">Each value chosen in a filter, counted once per search. {filtersSinceWords(searches.allFiltersSince)}</p>
          </div>
          <div className="min-w-0 lg:col-span-2">
            <Table head={["Most-saved searches (now)", "Subscribers"]}>
              {saved.top.map((s, i) => <tr key={i}><td className="px-4 py-2">{s.text}</td><td className="px-4 py-2 tabular-nums">{s.n}</td></tr>)}
              {saved.top.length === 0 ? <tr><td colSpan={2} className="px-4 py-3 text-slate">No saved searches yet</td></tr> : null}
            </Table>
            <p className="mt-2 text-sm text-slate">
              {saved.total} saved {saved.total === 1 ? "search" : "searches"} from {saved.subscribers} confirmed {saved.subscribers === 1 ? "subscriber" : "subscribers"}, as they stand now (not only this period).
              {saved.parts.length ? <> Most often in them: {saved.parts.map((p, i) => <span key={`${p.label}${p.value}`}>{i ? ", " : ""}{p.label.toLowerCase()} {p.value} ({p.n})</span>)}.</> : null}
            </p>
          </div>
        </div>
      </Fold>

      <Fold title="Clicks from emails" hint="Clicks on vacancy links in the emails the site sends, by the kind of email. The clicks to the employer are part of “Apply clicks” above.">
        <Table head={["Email", "To the employer's vacancy", "To the vacancy's page here", "All clicks"]}>
          {mailClicks.map((m) => (
            <tr key={m.key}>
              <td className="px-4 py-2">{m.label}</td>
              <td className="px-4 py-2 tabular-nums">{m.toEmployer}</td>
              <td className="px-4 py-2 tabular-nums">{m.toPage}</td>
              <td className="px-4 py-2 tabular-nums">{m.toEmployer + m.toPage}</td>
            </tr>
          ))}
        </Table>
      </Fold>

      <Fold title="Campaigns (ads and tagged links)" hint="Visitors who arrived through an ad, or through a link you tagged for a campaign. Sign-ups are alert and early-access sign-ups; free trials started are counted separately.">
        <Table head={["Campaign", "Ad", "Visitors", "Sign-ups", "Sign-up rate", "Trials started", `Spend${spendUnit}`, `Cost per sign-up${spendUnit}`]}>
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
              <td className="px-4 py-2 tabular-nums">{c.spend === null ? "—" : spendText(c.spend, adInsights.ok ? adInsights.currency : null)}</td>
              <td className="px-4 py-2 tabular-nums">{c.spend === null ? "—" : c.alerts + c.waitlist ? spendText(c.spend / (c.alerts + c.waitlist), adInsights.ok ? adInsights.currency : null) : c.spend > 0 ? "no sign-ups" : "—"}</td>
            </tr>
          ))}
          {campaigns.length === 0 ? <tr><td colSpan={8} className="px-4 py-3 text-slate">No visits from ads or tagged links in this period.</td></tr> : null}
        </Table>
        <p className="mt-2 text-sm text-slate">
          Best first: the lowest cost per sign-up, then the most sign-ups for their visitors. Facebook and Instagram visits from the same ad are one row.{" "}
          {adInsights.ok
            ? <>Names and spend come from Meta for {period.title}, in {adInsights.currency}, the ad account&apos;s currency.</>
            : adInsights.reason === "not-configured"
              ? <>To see the campaigns&apos; and ads&apos; names and their spend here, let the site read your Meta ad account: in the site&apos;s settings on Netlify add a Meta token that may only read ads (META_ADS_TOKEN) and the ad account&apos;s number (META_AD_ACCOUNT_ID).</>
              : <>Meta didn&apos;t send names and spend this time{adInsights.message ? ` (${adInsights.message})` : ""}.</>}
        </p>
      </Fold>

      <Fold title="Other clicks">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Stat label="Premium button clicks" value={funnel.period.premiumClicks} hint={`clicks on buttons that lead to Premium; ${funnel.period.trials} free trials started${ev.waitlist_signups ? `; ${ev.waitlist_signups} joined early access` : ""}`} />
          <Stat label="EPSO book clicks" value={ev.book} hint="Clicks on the book box (EU institution pages). Sales show in your KDP reports." />
          <Stat label="Partner link clicks" value={ev.partner} hint="Clicks on partner offers (SafetyWing, Wise) on vacancy pages. Earnings show in each partner's dashboard." />
        </div>
        {waitlist.confirmed + waitlist.pending > 0 ? (
          <p className="mt-3 text-sm text-slate">
            Early-access list (from before paid alerts opened): {waitlist.confirmed} confirmed, {waitlist.pending} awaiting confirmation.{" "}
            <A href="/admin/subscribers" className="text-accent hover:underline">Email them from Subscribers</A>.
          </p>
        ) : null}
      </Fold>

      <Fold title="Paid services">
        <Card className="max-sm:p-4">
          <div className="grid gap-4 text-sm sm:grid-cols-3">
            <p className="text-ink">
              <span className="font-semibold">Netlify</span> (hosting):{" "}
              {netlify.deploys === null ? <>the number of deploys couldn&apos;t be read this time.</> : <>{netlify.deploys} production {netlify.deploys === 1 ? "deploy" : "deploys"} since {formatDate(netlify.since)}, about{" "}
              {netlify.deployCredits} of {netlify.monthly.toLocaleString("en-US")} credits.</>}
              <span className="block text-xs text-slate">Traffic credits (requests, bandwidth, server time) show only on Netlify&apos;s Usage page, which also emails you at 50%, 75% and 100%.</span>
            </p>
            <p className="text-ink">
              <span className="font-semibold">Claude</span> (CV matching): {usd(ai.claudeMonthUsd)} this month of a {usd(ai.budget)} budget
              {ai.claudeCalls ? <span className="text-slate"> ({ai.claudeCalls} calls)</span> : null}
              {ai.freeChecksUsd !== null ? <>, of which free CV checks: {usd(ai.freeChecksUsd)}</> : null}.
              <span className="block text-xs text-slate">
                CV matching stops for the rest of the month when the budget is reached. The budget is set in two places, and both must hold the same amount:
                a repository variable on GitHub and a setting on Netlify (both named AI_MONTHLY_BUDGET_USD). Your remaining credit shows only in the Claude Console.
              </span>
            </p>
            <p className="text-ink">
              <span className="font-semibold">DeepSeek</span> (vacancy details): {ai.deepseek ? <>{money(ai.deepseek.amount, ai.deepseek.currency)} left</> : "balance not read yet"}
              {ai.deepseek ? <span className="block text-xs text-slate">Checked {fmtDateTime(new Date(ai.deepseek.at))}, at each scheduled import.</span> : <span className="block text-xs text-slate">Read at each scheduled import.</span>}
            </p>
          </div>
        </Card>
      </Fold>

      <Fold title="Recent imports">
        <Table head={["Run", "Started", "Status", "New", "Updated", "Duplicates", "Problems"]}>
          {lastRuns.map((r) => (
            <tr key={r.id}>
              <td className="px-4 py-2"><A href={`/admin/imports/${r.id}`} className="text-accent hover:underline">#{r.id}</A> <span className="text-slate">{triggerWords(r.trigger)}</span></td>
              <td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(r.started_at)}</td>
              <td className="px-4 py-2"><StatusPill status={r.status} /></td>
              <td className="px-4 py-2 tabular-nums">{r.jobs_created}</td>
              <td className="px-4 py-2 tabular-nums">{r.jobs_updated}</td>
              <td className="px-4 py-2 tabular-nums">{r.duplicates}</td>
              <td className="px-4 py-2 tabular-nums">{r.feeds_failed + r.items_failed}</td>
            </tr>
          ))}
          {lastRuns.length === 0 ? <tr><td colSpan={7} className="px-4 py-3 text-slate">No imports yet</td></tr> : null}
        </Table>
      </Fold>

      <details className="mt-10 rounded-xl border border-rule bg-paper p-5">
        <summary className="cursor-pointer text-base font-semibold text-ink max-sm:flex max-sm:min-h-11 max-sm:items-center">Tools: concept test, billing self-check and Meta check</summary>
        <div className={`mt-4 rounded-xl p-4 ${verdict.tone}`}>
          <div className="text-sm font-medium">Concept test (all time): {verdict.title}</div>
          <div className="mt-1 text-sm">{verdict.text}</div>
          <div className="mt-1 text-xs opacity-80">
            Rule set before launch: pass at {pct(test.successRate)} or more, fail below {pct(test.failRate)}, from at least {test.minVisitors} visitors arriving from ads (the rule is in the site&apos;s settings file, site.config.ts).
            {BILLING_LIVE ? " Billing is live, so a conversion is a free trial started by someone who came from an ad (card required)." : " A conversion is joining early access."}
            {" "}{AD_MEANING} {AD_SIGNUP_MEANING}
          </div>
          {!BILLING_LIVE || planChoices.length ? (
            <div className="mt-2 text-sm">
              From before paid alerts opened: ad sign-ups that confirmed their email: {adConfirmed.n}. &quot;Which plan would you choose?&quot; (all sign-ups): {planCount("monthly")} monthly,{" "}
              {planCount("three_months")} 3 months, {planCount("would_not_pay")} wouldn&apos;t pay.
            </div>
          ) : null}
        </div>
        {BILLING_LIVE ? (
          <div className="mt-4">
            <div className="mb-2 text-sm font-medium text-ink">Billing self-check</div>
            <BillingSelfCheck />
            <p className="mt-3 text-sm text-slate">{dailyJob ? dailyJobSummary(dailyJob) : "The daily job's last run couldn't be read."}</p>
          </div>
        ) : null}
        <div className="mt-4">
          <div className="mb-2 text-sm font-medium text-ink">Meta (Facebook and Instagram ads) check</div>
          <MetaCheck />
          <MetaRecent />
        </div>
      </details>
    </AdminShell>
  );
}

/** What "from ads" means on this page, in one place, so every count says the same. */
const AD_MEANING = "From ads: a visit the ad platform marked as a click on an ad, one with a paid campaign tag on its link, or one that came from Facebook or Instagram.";
/** Sign-ups and trials keep the first visit's campaign tags but not the site it came from, so only the first half can be asked of them. */
const AD_SIGNUP_MEANING = "A sign-up or trial counts as from an ad when that person's first visit was marked as a click on an ad or had a paid campaign tag (the site they came from isn't kept with sign-ups).";

/** A campaign's spend or cost per sign-up, with its currency ("12.40 USD"); the bare number when the currency isn't known. */
function spendText(amount: number, currency: string | null): string {
  return currency ? `${amount.toFixed(2)} ${currency}` : amount.toFixed(2);
}

/** "Mark dealt with": a plain link in a table row, a button of full tap height in a phone's stacked card. */
const DEALT_WITH = "whitespace-nowrap text-accent hover:underline max-sm:mt-1 max-sm:min-h-11 max-sm:rounded-lg max-sm:border max-sm:border-rule max-sm:bg-paper max-sm:px-4";

const dayWords = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: ADMIN_TZ });

/** What "Trials that became paid" counted, and from when (see TrialOutcome in ./insights.ts). */
function trialOutcomeWords(f: Funnel): string {
  const t = f.trialOutcome;
  if (t.basis === "payments") {
    return `${t.paid} of the ${t.finished} free trials that finished since ${t.since ? dayWords(t.since) : "payments were first recorded"} were paid for; the rest ended without a payment. Counted from payment records, which are kept`;
  }
  return `of the ${t.finished} free ${t.finished === 1 ? "trial" : "trials"} that ended in the last 30 days, ${t.paid} ${t.paid === 1 ? "is" : "are"} paying now. Only the last 30 days for now: ${f.recordedFrom ? `every trial is counted from ${dayWords(new Date(f.recordedFrom.getTime() + 30 * 86_400_000))}, once payments have been recorded for 30 days` : "every trial is counted once payments have been recorded for 30 days (addresses of ended plans are deleted after 30 days, so older trials can't be counted)"}`;
}

/** What "Paid plans lost" divides by, stated, and from when it is complete. */
function churnWords(f: Funnel): string {
  const c = f.churn30;
  const base = `${c.lost} paid ${c.lost === 1 ? "plan" : "plans"} ended in the last 30 days, out of the ${c.base} paid ${c.base === 1 ? "plan" : "plans"} there were in that time (paying now, payment failed or paused, or ended)`;
  if (c.complete) return base;
  return `${base}. ${f.recordedFrom ? `Counted since ${dayWords(f.recordedFrom)}, when payments began to be recorded: a full 30 days from ${dayWords(new Date(f.recordedFrom.getTime() + 30 * 86_400_000))}` : "Ended plans count from the first one this version records as paid or unpaid; earlier ones aren't known"}`;
}

/** Under the search tables: from when every filter of a search has been recorded. */
function filtersSinceWords(since: Date | null): string {
  return since
    ? `Country, category, contract, employer type, language, experience and education filters are recorded since ${dayWords(since)}, when this version went live; earlier searches show only their keywords, organization, region and grade.`
    : "Country, category, contract, employer type, language, experience and education filters will be recorded once this version is live; until then searches show only their keywords, organization, region and grade.";
}

/**
 * The funnel for the chosen period, one row: visits → alert sign-ups → confirmed → trials started → became paying →
 * plans ended. Under the first four, their share of the step before; the last two have none: first payments mostly
 * belong to trials from an earlier period, and "Trials that became paid" under Now is the one rate for that.
 * Every number here counts what happened in the period; the "Now" cards above are the standing figures.
 */
function FunnelRow({ funnel, when, oneDay, signupsBefore, visitsBefore, visits }: { funnel: Funnel; when: string; oneDay: boolean; signupsBefore: number; visitsBefore: number; visits: { fresh: number; returning: number } }) {
  // "12.5% of sign-ups", or nothing to compare with yet.
  const of = (part: number, whole: number, what: string) => (whole ? `${share(part, whole)} of ${what}` : `no ${what} to compare with`);
  const p = funnel.period;
  const since = funnel.recordedFrom ? dayWords(funnel.recordedFrom) : null;
  const steps: { label: string; value: number; step?: string; note?: string; change?: number }[] = [
    {
      label: oneDay ? "Visitors" : "Visits", value: p.visits, change: visitsBefore,
      note: `${oneDay ? "people who opened the site" : "each day's visitors added up: someone who came on three days counts three times"}; ${visits.fresh} new, ${visits.returning} returning`,
    },
    { label: "Alert sign-ups", value: p.signups, step: of(p.signups, p.visits, oneDay ? "visitors" : "visits"), change: signupsBefore },
    { label: "Confirmed", value: p.confirmed, step: of(p.confirmed, p.signups, "sign-ups") },
    { label: "Trials started", value: p.trials, step: of(p.trials, p.confirmed, "confirmations"), note: `${p.premiumClicks} Premium button clicks` },
    {
      label: "Became paying", value: p.paying,
      note: p.payingComplete
        ? "first payments in this period"
        : `first payments in this period${since ? `; before ${since} only plans still paying could be counted` : "; only plans still paying can be counted until a first payment is recorded"}`,
    },
    {
      label: "Plans ended", value: p.ended,
      note: [`${p.endedPaid} after paying`, `${p.endedUnpaid} without ever paying`, p.endedUnknown ? `${p.endedUnknown} not known (they ended before this was recorded)` : ""].filter(Boolean).join(", "),
    },
  ];
  return (
    <Card className="mt-4 max-sm:p-4">
      <div className="text-sm text-slate">Funnel: what happened {when}</div>
      <ol className="mt-3 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-6">
        {steps.map((s, i) => (
          <li key={s.label} className={`min-w-0 ${i ? "lg:border-l lg:border-rule lg:pl-4" : ""}`}>
            <div className="text-sm text-ink">{s.label}</div>
            <div className="mt-0.5 font-display text-[1.7rem] font-semibold leading-tight tabular-nums text-ink sm:text-3xl">
              {s.value}{s.change !== undefined ? <Change now={s.value} before={s.change} /> : null}
            </div>
            {s.step ? <div className="mt-0.5 text-xs font-medium text-ink"><span aria-hidden="true">→ </span>{s.step}</div> : null}
            {s.note ? <div className="mt-0.5 text-xs text-slate">{s.note}</div> : null}
          </li>
        ))}
      </ol>
      <p className="mt-4 border-t border-rule pt-3 text-xs text-slate">
        All six numbers count what happened {when}, not the same people followed through: a trial that starts now is paid 14 days later, so
        the first payments here mostly belong to earlier trials. For how trials turn out, see &ldquo;Trials that became paid&rdquo; under Now.
      </p>
    </Card>
  );
}

const OPS_LABELS: Record<string, string> = {
  webhook: "Messages from Stripe",
  ai: "AI services",
  sync: "Scheduled import",
  emails: "Scheduled emails",
  accounts: "Accounts",
};

const FLAG_LABELS: Record<string, string> = {
  trial_blocked: "Second free trial blocked",
  customer_mismatch: "Stripe customer's email doesn't match",
  customer_unverified: "Stripe customer not checked yet",
  duplicate_subscription: "Second subscription for one address",
  trial_unconfirmed: "Trial canceled: address never confirmed",
};

/** "Sun 29 Nov" from "2026-11-29". */
/**
 * Organic visitors over time as a line, with visitors from ads as a dashed line for comparison
 * (the same counts as the table's Organic and From ads columns). Plain SVG, drawn on the server.
 */
function VisitsLine({ points }: { points: { label: string; organic: number; ads: number; future?: boolean }[] }) {
  if (!points.length) return null;
  // Hours that haven't come yet (today's view) keep their place on the scale but aren't drawn: a line down to 0 there would read as "nobody came".
  const drawn = points.filter((p) => !p.future);
  // T leaves room for the number above the highest point.
  const W = 720, H = 180, L = 28, R = 8, T = 22, B = 24;
  const showDots = points.length <= 40;
  // An even top, so the middle grid line is a whole number too.
  const high = Math.max(2, ...points.map((p) => Math.max(p.organic, p.ads)));
  const top = high % 2 ? high + 1 : high;
  const x = (i: number) => L + (points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const line = (k: "organic" | "ads") => drawn.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join("");
  const ticks = [0, Math.round(points.length / 2) - 1, points.length - 1].filter((v, i, a) => v >= 0 && a.indexOf(v) === i);
  return (
    // On a phone the chart keeps a readable size and scrolls sideways inside its card. The scroller runs right to
    // left, so it opens at its right-hand end, on the newest day, without any script (the chart itself reads left to right).
    <div className="overflow-x-auto [direction:rtl]">
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-auto w-full min-w-[34rem] [direction:ltr]" role="img" aria-label={`Visitors not from ads: ${drawn.map((p) => `${p.label} ${p.organic}`).join(", ")}`}>
      {[0, top / 2, top].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="currentColor" className="text-rule" strokeWidth="1" />
          <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="currentColor" className="text-slate">{v}</text>
        </g>
      ))}
      <path d={line("ads")} fill="none" stroke="#e05a47" strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" />
      <path d={line("organic")} fill="none" stroke="var(--brand)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {drawn.map((p, i) => (
        <circle key={i} cx={x(i)} cy={y(p.organic)} r={showDots ? 3 : 0} fill="var(--brand)"><title>{`${p.label}: ${p.organic} not from ads, ${p.ads} from ads`}</title></circle>
      ))}
      {/* Each day's organic visitors above its point (left out on long ranges, where they would crowd). */}
      {showDots
        ? drawn.map((p, i) => (
            // Below the point in a dip, where the line comes down to it from both sides, unless that would reach the dates; above it elsewhere.
            <text key={`n${i}`} x={x(i)} y={y(p.organic) + (i > 0 && i < drawn.length - 1 && p.organic < drawn[i - 1].organic && p.organic <= drawn[i + 1].organic && y(p.organic) + 20 < H - B - 2 ? 17 : -8)} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="11" fontWeight="600" fill="var(--brand)" aria-hidden="true">{p.organic}</text>
          ))
        : null}
      {ticks.map((i) => (
        <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="11" fill="currentColor" className="text-slate">{points[i].label}</text>
      ))}
    </svg>
    </div>
  );
}

/**
 * Small counts over time as lines (sign-ups, trials, payments; book and partner clicks), in the same style as the
 * visitors chart: each line's total in the legend, whole-number scale, future hours left out. Every day (or hour) has a
 * hover band that lights up and shows all its numbers; the numbers are also written above the points where they fit
 * (see `numbered` and the placing below). Plain SVG, drawn on the server.
 */
function TimeChart({ title, labels, future, series }: {
  title: string;
  labels: string[];
  future: boolean[];
  series: { name: string; color: string; values: number[]; dashed?: boolean }[];
}) {
  if (!labels.length) return null;
  const drawnCount = future.findIndex(Boolean) === -1 ? labels.length : future.findIndex(Boolean);
  const W = 520, H = 170, L = 26, R = 8, T = 14, B = 24;
  // Headroom above the highest point, so its number clears the scale's top label; an even top keeps the middle line whole.
  const high = Math.max(2, Math.ceil(Math.max(...series.flatMap((s) => s.values.slice(0, drawnCount))) * 1.2));
  const top = high % 2 ? high + 1 : high;
  const x = (i: number) => L + (labels.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const path = (v: number[]) => v.slice(0, drawnCount).map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join("");
  const ticks = [0, Math.round(labels.length / 2) - 1, labels.length - 1].filter((v, i, a) => v >= 0 && a.indexOf(v) === i);
  const total = (v: number[]) => v.reduce((a, b) => a + b, 0);
  // Numbers above the points for up to a month of days (or a day of hours), and on longer ranges while points
  // above zero are few enough not to crowd each other.
  const marked = series.reduce((n, s) => n + s.values.slice(0, drawnCount).filter(Boolean).length, 0);
  const numbered = labels.length <= 31 || marked <= 24;
  // Where each number goes: above its dot, moved sideways only when other series also have a point that day
  // (at most a third of a day's width), and left out when it would touch a number already placed (the hover
  // note still has every value).
  const step = labels.length > 1 ? (W - L - R) / (labels.length - 1) : W;
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const numberAt = new Map<string, { x: number; anchor: "start" | "middle" | "end" }>();
  if (numbered) {
    for (let i = 0; i < drawnCount; i++) {
      const here = series.map((s) => ({ s, v: s.values[i] })).filter((p) => p.v);
      here.forEach(({ s, v }, j) => {
        const shift = here.length > 1 ? (j - (here.length - 1) / 2) * Math.min(9, step / 3 / Math.max(1, (here.length - 1) / 2)) : 0;
        const anchor = i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle";
        const cx = x(i) + (i === 0 ? 4 : i === labels.length - 1 ? -4 : 0) + shift;
        const w = String(v).length * 6.5 + 3;
        const x0 = anchor === "start" ? cx : anchor === "end" ? cx - w : cx - w / 2;
        const box = { x0, x1: x0 + w, y0: y(v) - 16, y1: y(v) - 6 };
        if (placed.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) return;
        placed.push(box);
        numberAt.set(`${s.name}|${i}`, { x: cx, anchor });
      });
    }
  }
  return (
    <Card className="max-sm:p-4">
      <div className="text-sm text-slate">{title}</div>
      <div className="mt-1 flex min-h-[3.25rem] flex-wrap content-start gap-x-4 gap-y-1 text-xs text-slate">
        {series.map((s) => (
          <span key={s.name} className="inline-flex items-center gap-1.5">
            <span className="w-5" style={{ borderTop: `2px ${s.dashed ? "dashed" : "solid"} ${s.color}` }} />
            {s.name} ({total(s.values)} in all)
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full" role="img" aria-label={`${title}: ${series.map((s) => `${s.name} ${total(s.values)}`).join(", ")}`}>
        {[0, top / 2, top].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="currentColor" className="text-rule" strokeWidth="1" />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="currentColor" className="text-slate">{v}</text>
          </g>
        ))}
        {series.map((s) => (
          <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth="2.2" strokeDasharray={s.dashed ? "5 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {/* A dot on every point above zero, with its number above it (see `numbered`). */}
        {series.map((s) =>
          s.values.slice(0, drawnCount).map((v, i) =>
            v ? (
              <g key={`${s.name}${i}`} aria-hidden="true">
                <circle cx={x(i)} cy={y(v)} r="2.8" fill={s.color} />
                {numberAt.has(`${s.name}|${i}`) ? (
                  <text x={numberAt.get(`${s.name}|${i}`)!.x} y={y(v) - 6} textAnchor={numberAt.get(`${s.name}|${i}`)!.anchor} fontSize="10.5" fontWeight="600" fill={s.color} stroke="#fff" strokeWidth="3" paintOrder="stroke" strokeLinejoin="round">{v}</text>
                ) : null}
              </g>
            ) : null,
          ),
        )}
        {/* Hover bands: one per day (or hour), lit on hover, with all its numbers in the tooltip. */}
        {labels.slice(0, drawnCount).map((l, i) => {
          const half = labels.length > 1 ? (W - L - R) / (labels.length - 1) / 2 : (W - L - R) / 2;
          return (
            <rect key={`h${i}`} x={Math.max(L, x(i) - half)} y={T} width={Math.min(x(i) + half, W - R) - Math.max(L, x(i) - half)} height={H - T - B} className="fill-transparent hover:fill-[rgba(10,79,168,0.08)]">
              <title>{`${l}: ${series.map((s) => `${s.name} ${s.values[i]}`).join(", ")}`}</title>
            </rect>
          );
        })}
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle"} fontSize="11" fill="currentColor" className="text-slate">{labels[i]}</text>
        ))}
      </svg>
    </Card>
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
      {rest ? <span className="whitespace-nowrap text-slate">+{rest} from other countries</span> : null}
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
  return `${when} Billing safety: ${b.unconfirmed.canceled} unconfirmed trial(s) canceled (${b.unconfirmed.failed} failed), ${b.cancelRetries.canceled} earlier cancel(s) retried (${b.cancelRetries.failed} failed), ${b.customers.verified} customer(s) checked, ${b.customers.mismatch} mismatch(es), ${b.customers.unverified} still unchecked.${b.overdue ? ` Plans past their end without Stripe's cancel event: ${b.overdue.ended} ended here, ${b.overdue.running} still running in Stripe (their cancel date was updated), ${b.overdue.unchecked} not checked.` : ""}`;
}


/** Visitors and conversions per campaign (first touch: utm_* tags, or Meta's or Microsoft's click ID). */
async function campaignStats(range: Range): Promise<CampaignRow[]> {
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
