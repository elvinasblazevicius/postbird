/**
 * Scheduled emails:
 *  - runDigest(): the free weekly email (when siteConfig.freeWeeklyEmail is
 *    on), sent on Mondays (or by Wednesday when Monday's run was missed): for
 *    each free subscriber, the new vacancies of the
 *    past week that match their one saved search (or the week's newest when
 *    they chose none). Nothing is sent to someone with no new matches.
 *    Subscribers with a plan never get it; they get runAlerts() instead.
 *  - runAlerts(): paid email alerts, one email per subscriber, daily or weekly:
 *    the new matches of all their saved searches in one list, then the new
 *    vacancies that fit their CV. No vacancy is ever listed twice for the same
 *    subscriber (alert_jobs_sent).
 * Both are safe to run more often than needed (they skip what was already sent).
 *  - runDailyJob(): the daily job (billing safety checks, plan emails, then the two above), each
 *    task on its own so one failure doesn't stop the rest.
 */
import { OPEN_DAY_ZONE } from "@/lib/open-day";
import { createHash } from "node:crypto";
import siteConfig from "@site-config";
import { deleteAccountsWhosePlanEnded } from "@/lib/delete-account";
import { continueUrl, weeklyCheckoutLinks } from "@/lib/billing/checkout-links";
import { BILLING_LIVE } from "@/lib/billing/live";
import { runPlanEmails, type PlanEmailsResult } from "@/lib/billing/notices";
import { ALERT_STATUSES, LIVE_STATUSES } from "@/lib/billing/statuses";
import { hadTrialBefore, runBillingSafety, type BillingSafetyResult, type PlanHistory } from "@/lib/billing/subscriptions";
import { trialUsedElsewhereIds } from "@/lib/billing/trial-markers";
import { sql, transaction } from "@/lib/db";
import { batchKey, isEmailConfigured, sendBatch, sendEmail, type OutgoingEmail } from "@/lib/email";
import { recordDailyJob } from "@/lib/heartbeat";
import { recordOpsEvent } from "@/lib/ops-events";
import { alertEmail, alertListing, CV_MATCHES_LISTED, SAVED_REMINDER_DAYS, savedReminderEmail, weeklyEmail, withStopLinks, type AlertGroup } from "@/lib/email-templates";
import { acquireLock, releaseLock } from "@/lib/feeds/sync";
import { closedMatches, cvMatchedJobs, filtersFromQuery, jobsUrl, savedJobsClosingSoon, searchJobs, type JobListItem } from "@/lib/jobs";
import { sameVacancyKey } from "@/lib/vacancy-key";
import { GOOD } from "@/lib/matching/score";
import { FREE_SAVED_SEARCHES, MAX_SAVED_SEARCHES } from "@/lib/saved-search-limit";
import { describeSearch } from "@/lib/saved-searches";
import { absoluteUrl } from "@/lib/site";

export function isoWeekKey(d = new Date()): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Monday 00:00 UTC of the (ISO, Monday-first) week that contains d. */
export function weekStart(d: Date): Date {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() || 7) - 1));
  return t;
}

/** The free weekly email goes out on this day (UTC; 1 = Monday). The scheduled job runs every day from 06:23 UTC (two later runs the same day are fallbacks). */
export const WEEKLY_SEND_DAY = 1;
/**
 * The last day (UTC; 3 = Wednesday) a week's email may still start when no run
 * started it on Monday (the job didn't run, or the host was down), so one
 * missed run doesn't lose the week. Later in the week it waits for next Monday.
 */
export const WEEKLY_LAST_START_DAY = 3;
/** Matches listed in the free weekly email (the rest are behind its "See all" button). */
const WEEKLY_JOBS_PER_SEARCH = 10;
/** The weekly email covers vacancies first seen in this many days before the week's first run. */
const WEEK_HOURS = 7 * 24;
/**
 * Someone emailed before gets everything listed since that email, up to this much further back than
 * the week: a run that starts later than last week's (minutes on a Monday, days when Monday's run was
 * missed), or a first email sent early on a Monday, would otherwise leave a gap nobody is ever sent.
 */
const WEEKLY_CATCH_UP_HOURS = 3 * 24;

export type DigestResult = {
  status: "sent" | "skipped" | "failed";
  periodKey: string;
  recipients: number;
  sent: number;
  failed: number;
  /** Free subscribers checked whose search had no new match this week (sent nothing). */
  empty: number;
  /** New vacancies (all of them, before matching) in the week's window. */
  jobs: number;
  message: string | null;
};

/** Of subscriber `s`, the searches the free weekly email follows (searchLimit), each with how many more are paused. */
const followedSearches = () => sql`(
  select x.*, greatest(0, count(*) over () - (case when s.early_member then ${MAX_SAVED_SEARCHES}::int else ${FREE_SAVED_SEARCHES}::int end))::int as paused
  from saved_searches x where x.subscriber_id = s.id order by x.created_at, x.id
  limit case when s.early_member then ${MAX_SAVED_SEARCHES}::int else ${FREE_SAVED_SEARCHES}::int end)`;

type WeeklyRow = {
  /** Saved searches past the free plan's limit (a Premium plan ended). */
  paused: number;
  id: number;
  email: string;
  last_digest_at: Date | null;
  search_id: number | null;
  search: string;
  label: string | null;
  /** The member's own name for the alert (heads its section instead of the label). */
  name: string | null;
  last_sent_at: Date | null;
};

/** One subscriber's weekly email: `row` is their first search (their address and plan); `rows`, all their searches. */
type WeeklyOut = { row: WeeklyRow; rows: WeeklyRow[]; groups: AlertGroup[]; trialUrl: string; closedBefore: number };

/** Many free subscribers share a search (often ""): each window, label and closed count is looked up once per run. */
type WeeklyLookups = {
  cache: Map<string, Promise<{ items: JobListItem[]; total: number }>>;
  labels: Map<string, Promise<string | null>>;
  closed: Map<string, Promise<string[]>>;
};
const weeklyLookups = (): WeeklyLookups => ({ cache: new Map(), labels: new Map(), closed: new Map() });

/**
 * One subscriber's sections of the weekly email (one per saved search with something new), and how
 * many of their matches of the past week closed before it (`countClosed`; 0 when that lookup fails,
 * which never holds the email back). Throws when a search lookup fails.
 */
async function weeklyGroups(rows: WeeklyRow[], from: Date, until: Date, look: WeeklyLookups, countClosed: boolean): Promise<{ groups: AlertGroup[]; closedBefore: number }> {
  const groups: AlertGroup[] = [];
  // By vacancy (title, organization, closing date), so one posted twice and matched by two searches counts once.
  const closedIds = new Set<string>();
  for (const r of rows) {
    // Only what wasn't in an earlier email (weekly, or paid alerts before a plan ended): a week back
    // for someone never emailed, and since their last email otherwise (WEEKLY_CATCH_UP_HOURS).
    const last = Math.max(r.last_digest_at ? new Date(r.last_digest_at).getTime() : 0, r.last_sent_at ? new Date(r.last_sent_at).getTime() : 0);
    const since = new Date(last ? Math.max(from.getTime() - WEEKLY_CATCH_UP_HOURS * 3_600_000, last) : from.getTime());
    const filters = filtersFromQuery(r.search);
    const key = `${r.search}|${since.getTime()}`;
    if (countClosed) {
      // "Within the past week" in the email: never further back than the week, whatever `since` is.
      if (!look.closed.has(key)) {
        look.closed.set(key, closedMatches({ ...filters, page: undefined, posted: undefined }, new Date(Math.max(since.getTime(), from.getTime())), until).catch((e: Error) => {
          console.error("closed matches lookup failed", e.message);
          return [];
        }));
      }
      for (const id of await look.closed.get(key)!) closedIds.add(id);
    }
    if (!look.cache.has(key)) {
      const p = searchJobs({ ...filters, page: undefined, posted: undefined, sort: filters.q ? "relevance" : "newest", listedAfter: since, listedUntil: until, excludeDemo: true }, WEEKLY_JOBS_PER_SEARCH);
      p.catch(() => {}); // awaited below (and by later subscribers with the same search)
      look.cache.set(key, p);
    }
    const res = await look.cache.get(key)!;
    if (res.total === 0) continue;
    if (!look.labels.has(r.search)) {
      const l = r.search ? describeSearch(r.search) : Promise.resolve(null);
      l.catch(() => {});
      look.labels.set(r.search, l);
    }
    // The member's name for the alert when it has one (escaped in the email like any label).
    const label = r.name || (r.search ? (r.label || (await look.labels.get(r.search)!) || "Your search") : "All new vacancies");
    groups.push({
      label,
      searchId: r.search_id,
      // "See all" opens the search on the site, limited to the past week (close to, not exactly, the email's window).
      url: absoluteUrl(jobsUrl({ ...filters, page: undefined, sort: undefined, posted: "7" })) + "&utm_source=digest&utm_medium=email",
      jobs: res.items,
      total: res.total,
    });
  }
  return { groups, closedBefore: closedIds.size };
}

/** The public trial form, for when no straight-to-checkout link could be made. */
const weeklyTrialUrl = (rows: WeeklyRow[]) =>
  absoluteUrl(`/pricing/trial?${rows.length === 1 && rows[0].search ? `search=${encodeURIComponent(rows[0].search)}&` : ""}utm_source=digest&utm_medium=email`);

/**
 * The free weekly email. Runs from the daily scheduled job and starts on
 * Mondays (UTC), or on Tuesday or Wednesday when no run started that week's
 * email yet (a missed Monday): the first run of an ISO week records the week
 * in `digests` and its start time is the week's cut-off, so a retry later in
 * the week (when that run failed or was cut off) covers exactly the same
 * window and sends the same email. Each subscriber gets at most one weekly
 * email per ISO week (last_digest_at). force (the admin's "send now"): skips
 * the day rule and the "already done" check, never the one-per-week rule.
 * `at` replaces the database clock for the day and week rules (tests only).
 */
export async function runDigest(opts: { force?: boolean; at?: Date } = {}): Promise<DigestResult> {
  const [{ now }] = await sql<{ now: Date }[]>`select now() as now`;
  const at = opts.at ?? new Date(now);
  const periodKey = isoWeekKey(at);
  const base: DigestResult = { status: "skipped", periodKey, recipients: 0, sent: 0, failed: 0, empty: 0, jobs: 0, message: null };
  if (!siteConfig.freeWeeklyEmail) return { ...base, message: "The free weekly email is switched off (freeWeeklyEmail in site.config.ts)." };
  if (!isEmailConfigured()) return { ...base, message: "Email sending is not configured (RESEND_API_KEY missing)." };

  const holder = `digest-${Date.now()}`;
  if (!(await acquireLock("digest", holder, 15))) return { ...base, message: "A digest is already being sent." };
  try {
    const existing = (await sql<{ status: string }[]>`select status from digests where period_key = ${periodKey}`)[0];
    if (existing?.status === "done" && !opts.force) return { ...base, message: `The weekly email for ${periodKey} was already sent.` };
    // A week that hasn't started sending yet starts Monday to Wednesday only; one that started (and failed) is retried any day.
    const day = at.getUTCDay() || 7;
    if (!existing && !opts.force && (day < WEEKLY_SEND_DAY || day > WEEKLY_LAST_START_DAY)) {
      return { ...base, message: "The weekly email goes out on Mondays (or by Wednesday if Monday's run was missed)." };
    }

    // started_at is kept from the week's first run: it is the cut-off of the week's window.
    const [{ cutoff }] = await sql<{ cutoff: Date }[]>`
      insert into digests (period_key, status) values (${periodKey}, 'running')
      on conflict (period_key) do update set status = 'running'
      returning started_at as cutoff`;
    const until = new Date(cutoff);
    const from = new Date(until.getTime() - WEEK_HOURS * 3_600_000);
    const [{ total }] = await sql<{ total: number }[]>`
      select count(*)::int as total from jobs
      where status = 'active' and not is_demo and not held and coalesce(listed_at, first_seen_at) > ${from} and coalesce(listed_at, first_seen_at) <= ${until}`;

    // Free subscribers not yet emailed this week, one row per saved search (none: '' = every new vacancy).
    // The email has a section for each search (the daily alerts' layout), at most 50 vacancies in all.
    const searchRows = await sql<WeeklyRow[]>`
      select s.id::int as id, s.email, s.last_digest_at,
             ss.id::int as search_id, coalesce(ss.search, '') as search, ss.label, ss.name, ss.last_sent_at, coalesce(ss.paused, 0) as paused
      from subscribers s
      left join lateral ${followedSearches()} ss on true
      where s.status = 'confirmed' and s.weekly_email
        -- With a plan (LIVE_STATUSES): paid alerts (or none while on hold), never the free weekly email.
        and s.billing_status <> all(${LIVE_STATUSES})
        and (s.last_digest_at is null or s.last_digest_at < ${weekStart(at)})
      order by s.id, ss.created_at, ss.id`;
    const bySubscriber = new Map<number, WeeklyRow[]>();
    for (const r of searchRows) bySubscriber.set(r.id, [...(bySubscriber.get(r.id) ?? []), r]);
    const recipients = [...bySubscriber.values()];

    let sent = 0, failed = 0, empty = 0;
    const errors: string[] = [];
    const outbox: WeeklyOut[] = [];
    const look = weeklyLookups();

    const flush = async () => {
      if (!outbox.length) return;
      const pending = outbox.splice(0, outbox.length);
      // Current links and status at send time: anyone who unsubscribed or started a plan meanwhile is skipped.
      const current = await sql<(PlanHistory & { id: number; email: string; manage_token: string; unsubscribe_token: string })[]>`
        select id::int as id, email, manage_token, unsubscribe_token, confirmed_at, paddle_subscription_id, billing_status, trial_ends_at, canceled_at, unconfirmed_trial_sub from subscribers
        where id = any(${pending.map((o) => o.row.id)}) and status = 'confirmed' and weekly_email and billing_status <> all(${LIVE_STATUSES})
          -- Not anyone emailed meanwhile (a first-matches email sent on confirming while this run was going).
          and (last_digest_at is null or last_digest_at < ${weekStart(at)})`;
      const byId = new Map(current.map((c) => [c.id, c]));
      const chunk = pending.filter((o) => byId.has(o.row.id));
      if (!chunk.length) return;
      // One trial per person: addresses deleted after a plan and signed up again keep their trial
      // marker, and another form of the same address (name+x@, Gmail dots) may have had a plan.
      const elsewhere = await trialUsedElsewhereIds(current.map((c) => ({ id: c.id, email: c.email })));
      // The address is proven (confirmed, and this email reaches it), so the upgrade link goes straight
      // to checkout instead of the public form, which would only email it a link first.
      const checkout = BILLING_LIVE ? await weeklyCheckoutLinks(periodKey, chunk.map((o) => ({ subscriberId: o.row.id, search: o.row.search || null }))) : new Map<number, string>();
      const msgs: OutgoingEmail[] = chunk.map((o) => {
        const c = byId.get(o.row.id)!;
        const oneClick = absoluteUrl(`/api/unsubscribe?token=${c.unsubscribe_token}`);
        return {
          to: c.email,
          ...weeklyEmail({
            groups: withStopLinks(o.groups, c.unsubscribe_token),
            paused: o.row.paused,
            search: o.row.search,
            trialUrl: checkout.has(c.id) ? continueUrl(checkout.get(c.id)!) : o.trialUrl,
            // One free trial per person: someone who had a plan isn't offered another trial.
            hadTrial: hadTrialBefore(c, elsewhere.has(c.id)),
            closedBefore: o.closedBefore,
            accountUrl: absoluteUrl(`/alerts/manage?token=${c.unsubscribe_token}`),
            unsubscribeUrl: absoluteUrl(`/alerts/unsubscribe?token=${c.unsubscribe_token}`),
          }),
          headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
          idempotencyKey: `digest:${periodKey}:${o.row.id}`,
        };
      });
      // One key per batch, built from each message's key digest:{week}:{subscriberId}: a retry of
      // the same recipients that already went out is not sent twice, and a different set of
      // recipients (someone unsubscribed or joined in between) never reuses a key. The week's
      // window is fixed (cut-off above), so a retry sends the same message under the same key.
      // If Resend rejects the batch (422), its messages go one by one under their own keys.
      const res = await sendBatch(msgs, () => batchKey(`digest:${periodKey}`, chunk.map((o) => `digest:${periodKey}:${o.row.id}`)));
      sent += res.sent;
      failed += res.failed;
      errors.push(...res.errors);
      // Only the messages Resend accepted count as sent; the rest are retried by the next run this week.
      const done = chunk.filter((_, j) => res.delivered[j]);
      if (done.length) {
        await sql`update subscribers set last_digest_at = ${until} where id = any(${done.map((o) => o.row.id)})`;
        const searchIds = done.flatMap((o) => o.rows.map((r) => r.search_id)).filter((x): x is number => x !== null);
        if (searchIds.length) {
          await sql`update saved_searches set last_sent_at = ${until} where id = any(${searchIds}) and (last_sent_at is null or last_sent_at < ${until})`;
        }
      }
    };

    for (const rows of recipients) {
      let made: Awaited<ReturnType<typeof weeklyGroups>>;
      try {
        // The closed count is only said in the line that offers the plan.
        made = await weeklyGroups(rows, from, until, look, BILLING_LIVE);
      } catch (e) {
        // This subscriber's search failed: not sent and still due (the week stays open for the
        // next run); everyone else's email goes out as usual.
        failed++;
        errors.push(`Search lookup failed: ${(e as Error).message}`);
        continue;
      }
      if (!made.groups.length) { empty++; continue; }
      outbox.push({ row: rows[0], rows, groups: made.groups, trialUrl: weeklyTrialUrl(rows), closedBefore: made.closedBefore });
      if (outbox.length >= 100) await flush();
    }
    await flush();

    const message = errors.length ? errors.slice(0, 3).join("; ") : null;
    // A week with failures stays open, so the next daily run retries the subscribers not yet emailed.
    await sql`
      update digests set status = ${failed ? "failed" : "done"}, recipients = ${recipients.length - empty}, sent = ${sent},
        failed = ${failed}, jobs_included = ${total}, message = ${message}, finished_at = now()
      where period_key = ${periodKey}`;
    return { status: failed && !sent ? "failed" : "sent", periodKey, recipients: recipients.length - empty, sent, failed, empty, jobs: total, message };
  } finally {
    await releaseLock("digest", holder);
  }
}

/**
 * The first free email, right after a sign-up is confirmed (confirmAction in src/app/actions.ts):
 * the vacancies of the past week that match the new subscriber's search and are still open, so the
 * first thing they get isn't a wait until Monday. Only for someone never sent a weekly email, on the
 * free email (no plan), and only once: the subscriber is claimed in one statement (last_digest_at),
 * so a second confirmation or a double click sends nothing. With no match, or when sending fails,
 * the claim is undone and Monday's email covers the week as it always did. The searches' last_sent_at
 * is set, so Monday's email lists only what came after this one.
 */
export async function sendFirstMatches(subscriberId: number): Promise<"sent" | "empty" | "skipped" | "failed"> {
  if (!siteConfig.freeWeeklyEmail || !isEmailConfigured()) return "skipped";
  // Milliseconds, so the same instant can be matched again from here (release below).
  const [c] = await sql<(PlanHistory & { email: string; unsubscribe_token: string; until: Date })[]>`
    update subscribers set last_digest_at = date_trunc('milliseconds', now())
    where id = ${subscriberId} and status = 'confirmed' and weekly_email and billing_status <> all(${LIVE_STATUSES}) and last_digest_at is null
    returning email, unsubscribe_token, confirmed_at, paddle_subscription_id, billing_status, trial_ends_at, canceled_at, unconfirmed_trial_sub, last_digest_at as until`;
  if (!c) return "skipped";
  const until = new Date(c.until);
  const release = async () => {
    await sql`update subscribers set last_digest_at = null where id = ${subscriberId} and last_digest_at = ${until}`.catch((e: Error) => console.error("first matches: release failed", e.message));
  };
  try {
    const rows = await sql<WeeklyRow[]>`
      select s.id::int as id, s.email, null::timestamptz as last_digest_at,
             ss.id::int as search_id, coalesce(ss.search, '') as search, ss.label, ss.name, ss.last_sent_at, coalesce(ss.paused, 0) as paused
      from subscribers s
      left join lateral ${followedSearches()} ss on true
      where s.id = ${subscriberId}
      order by ss.created_at, ss.id`;
    const from = new Date(until.getTime() - WEEK_HOURS * 3_600_000);
    const { groups } = await weeklyGroups(rows, from, until, weeklyLookups(), false);
    if (!groups.length) {
      await release();
      return "empty";
    }
    const elsewhere = await trialUsedElsewhereIds([{ id: subscriberId, email: c.email }]);
    const oneClick = absoluteUrl(`/api/unsubscribe?token=${c.unsubscribe_token}`);
    const res = await sendEmail({
      to: c.email,
      ...weeklyEmail({
        groups: withStopLinks(groups, c.unsubscribe_token),
        paused: rows[0].paused,
        search: rows[0].search,
        trialUrl: weeklyTrialUrl(rows),
        hadTrial: hadTrialBefore(c, elsewhere.has(subscriberId)),
        first: true,
        accountUrl: absoluteUrl(`/alerts/manage?token=${c.unsubscribe_token}`),
        unsubscribeUrl: absoluteUrl(`/alerts/unsubscribe?token=${c.unsubscribe_token}`),
      }),
      headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      idempotencyKey: `first-weekly:${subscriberId}`,
    });
    if (!res.ok) {
      console.error("first matches: send failed", res.error);
      await release();
      return "failed";
    }
    const searchIds = rows.map((r) => r.search_id).filter((x): x is number => x !== null);
    if (searchIds.length) await sql`update saved_searches set last_sent_at = ${until} where id = any(${searchIds}) and (last_sent_at is null or last_sent_at < ${until})`;
    return "sent";
  } catch (e) {
    console.error("first matches failed", (e as Error).message);
    await release();
    return "failed";
  }
}

/**
 * Runs fn over items, at most `limit` at a time; resolves once all are done (rejects on the first
 * failure, so callers that must go on past a failed item catch inside fn).
 */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ── Paid email alerts ────────────────────────────────────────

/**
 * Matches fetched per saved search for one paid alert (the rest are behind a "See all" link).
 * The email lists at most MAX_JOBS_PER_EMAIL (50) in all, shared evenly between the searches (capGroups).
 */
const JOBS_PER_SEARCH = 20;
/**
 * When a subscriber is due, by "alert days": days that start at 06:00 UTC, when the first email run of the
 * day is scheduled. Daily: once per alert day, and not within 6 hours of the last email. Weekly: 7 alert
 * days after the last one, so the weekday holds. GitHub starts the scheduled email runs anywhere from on
 * time to many hours late, so a fixed "20 hours since the last one" skipped a day whenever one day's run
 * was late and the next day's less late; by the alert day, the first run of each day sends, and a run that
 * started so late that it crossed midnight still belongs to the day it was meant for.
 */
const ALERT_DAY_STARTS_HOUR_UTC = 6;
const MIN_HOURS_BETWEEN_DAILY = 6;
const WEEKLY_ALERT_DAYS = 7;
/** At most this many alert searches run at once (each takes up to two of the pool's connections, see src/lib/db.ts). */
const ALERT_SEARCH_CONCURRENCY = 4;
/** First email for a search: vacancies first seen in the last day or week. */
const FIRST_WINDOW_HOURS = { daily: 24, weekly: 7 * 24 } as const;
/** Never look back further than this (e.g. after a paused subscription resumes). */
const MAX_WINDOW_HOURS = { daily: 7 * 24, weekly: 14 * 24 } as const;

export type AlertsResult = { status: "sent" | "skipped" | "failed"; due: number; sent: number; failed: number; empty: number; message: string | null };


type DueRow = { id: number; email: string; frequency: "daily" | "weekly"; plan_started_at: Date | null };

/**
 * The idempotency key of one paid alert: the subscriber and where each of its
 * searches' windows starts (its last_sent_at, or "new" for a search never
 * emailed). A run that stopped after Resend accepted the email but before
 * last_sent_at was written builds the same key again, so a run soon after
 * can't send the same email twice; once last_sent_at moves on, the next email
 * gets a new key. Pure, so it is unit-tested.
 */
export function alertKey(subscriberId: number, searches: { id: number; last_sent_at: Date | string | null }[]): string {
  const windows = [...searches]
    .sort((a, b) => a.id - b.id)
    .map((x) => `${x.id}@${x.last_sent_at ? new Date(x.last_sent_at).toISOString() : "new"}`)
    .join(",");
  return `alert:${subscriberId}:${createHash("sha256").update(windows).digest("hex").slice(0, 32)}`;
}
type SearchRow = { id: number; subscriber_id: number; search: string; label: string | null; name: string | null; last_sent_at: Date | null };

/**
 * Sends paid alerts to subscribers in trial or paying (billing_status
 * trialing/active) who are due by their frequency. For each saved search it
 * looks for open vacancies first seen after the search's last_sent_at (or the
 * last 24 hours / 7 days for a new search) and up to the start of this run.
 * Premium subscribers with a matched CV also get the open vacancies that fit it
 * best and that no email has listed yet. A vacancy an earlier alert listed to the subscriber is never listed
 * again (alert_jobs_sent, recorded once Resend accepted the email), and the
 * email lists each vacancy once (alertListing). Subscribers with nothing new
 * get nothing and stay due. After a successful send every search of that
 * subscriber gets last_sent_at = the run's start time, together with the
 * record of the listed vacancies in one transaction, so nothing is sent twice
 * and nothing falls between runs. Each email's
 * idempotency key comes from its searches' windows (alertKey).
 * The account and unsubscribe links are read just before each batch is sent,
 * so they are always the subscriber's current ones (the account link changes
 * when someone asks for it by email), and anyone who unsubscribed or stopped
 * paying during the run is skipped.
 */
export async function runAlerts(opts: { limit?: number; /** The run's clock, for tests (default: the database's now()). */ now?: Date } = {}): Promise<AlertsResult> {
  const base: AlertsResult = { status: "skipped", due: 0, sent: 0, failed: 0, empty: 0, message: null };
  if (!isEmailConfigured()) return { ...base, message: "Email sending is not configured (RESEND_API_KEY missing)." };

  const holder = `alerts-${Date.now()}`;
  if (!(await acquireLock("digest", holder, 15))) return { ...base, message: "Emails are already being sent." };
  try {
    // One clock for the whole run: the database's.
    const now = opts.now ?? (await sql<{ now: Date }[]>`select now() as now`)[0].now;
    // A plan that went live since the last email is due at once: the free weekly email may have set
    // last_sent_at this morning, and the first paid alert shouldn't wait a day for it.
    const due = await sql<DueRow[]>`
      select s.id::int as id, s.email, s.frequency, s.plan_started_at
      from subscribers s
      where s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES})
        and exists (select 1 from saved_searches ss where ss.subscriber_id = s.id)
        and ((select case
                 when l.last is null then true
                 when s.frequency = 'daily' then l.last_day < l.today
                                              and l.last <= ${now}::timestamptz - make_interval(hours => ${MIN_HOURS_BETWEEN_DAILY}::int)
                 else l.today - l.last_day >= ${WEEKLY_ALERT_DAYS}::int
               end
               from (select max(ss.last_sent_at) as last,
                            ((max(ss.last_sent_at) - make_interval(hours => ${ALERT_DAY_STARTS_HOUR_UTC}::int)) at time zone 'utc')::date as last_day,
                            ((${now}::timestamptz - make_interval(hours => ${ALERT_DAY_STARTS_HOUR_UTC}::int)) at time zone 'utc')::date as today
                     from saved_searches ss where ss.subscriber_id = s.id) l)
             or (s.plan_started_at is not null
                 and not exists (select 1 from saved_searches ss where ss.subscriber_id = s.id and ss.last_sent_at >= s.plan_started_at)))
      order by s.id
      limit ${opts.limit ?? 5000}`;
    if (due.length === 0) return { ...base, status: "sent", message: "No subscribers due." };

    const searches = await sql<SearchRow[]>`
      select id::int as id, subscriber_id::int as subscriber_id, search, label, name, last_sent_at
      from saved_searches where subscriber_id = any(${due.map((d) => d.id)}) order by created_at, id`;

    // Premium subscribers whose CV has been matched: their alert starts with the new vacancies that fit it best.
    // `fresh`: matched in the last hours (matching runs after every import, the last just before the emails), so
    // most new vacancies were checked; only then does the email say none checked so far fits (not after days of a
    // used-up AI budget or an AI outage). The wording claims no more than that.
    const cvRows = await sql<{ id: number; manage_token: string; fresh: boolean }[]>`
      select s.id::int as id, s.manage_token, c.matched_at >= ${now}::timestamptz - interval '6 hours' as fresh
      from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
      where c.subscriber_id = any(${due.map((d) => d.id)}) and c.matched_at is not null`.catch(() => []);
    const cvTokens = new Map(cvRows.map((r) => [r.id, r.manage_token]));
    const cvFresh = new Set(cvRows.filter((r) => r.fresh).map((r) => r.id));

    // What earlier alerts listed to each subscriber: never listed again.
    const sentBefore = new Map<number, Set<number>>();
    for (const r of await sql<{ s: number; j: number }[]>`
      select subscriber_id::int as s, job_id::int as j from alert_jobs_sent where subscriber_id = any(${due.map((d) => d.id)})`) {
      if (!sentBefore.has(r.s)) sentBefore.set(r.s, new Set());
      sentBefore.get(r.s)!.add(r.j);
    }
    // Nor one they have already applied to (or marked further along).
    for (const r of await sql<{ s: number; j: number }[]>`
      select subscriber_id::int as s, job_id::int as j from saved_jobs
      where subscriber_id = any(${due.map((d) => d.id)}) and coalesce(stage, 'saved') <> 'saved'`) {
      if (!sentBefore.has(r.s)) sentBefore.set(r.s, new Set());
      sentBefore.get(r.s)!.add(r.j);
    }
    // Nor a later copy of one: employers post the same vacancy again (same title, organization, place
    // and closing date), and the newest copy is the one listed. Only vacancies still open can have one.
    const sentCopies = new Map<number, Set<string>>();
    for (const r of await sql<(Parameters<typeof sameVacancyKey>[0] & { s: number })[]>`
      select a.subscriber_id::int as s, j.title, o.name as org_name, j.country_code, j.city, j.location_text, j.deadline::text as deadline
      from alert_jobs_sent a join jobs j on j.id = a.job_id left join organizations o on o.id = j.organization_id
      where a.subscriber_id = any(${due.map((d) => d.id)}) and (j.deadline is null or j.deadline >= (now() at time zone ${OPEN_DAY_ZONE})::date)`) {
      if (!sentCopies.has(r.s)) sentCopies.set(r.s, new Set());
      sentCopies.get(r.s)!.add(sameVacancyKey(r));
    }
    const unsent = <T extends JobListItem>(subId: number, jobs: T[]) =>
      jobs.filter((j) => !sentBefore.get(subId)?.has(Number(j.id)) && !sentCopies.get(subId)?.has(sameVacancyKey(j)));

    let sent = 0, failed = 0, empty = 0;
    const errors: string[] = [];
    const outbox: { sub: DueRow; groups: AlertGroup[]; cv: AlertGroup | null; cvMatched: boolean; reminders: JobListItem[]; key: string }[] = [];
    // Premium's deadline reminders for vacancies they saved: at the top of the alert they get today
    // (the rest go out in an email of their own, runSavedReminders).
    const reminders = await savedJobsClosingSoon(due.map((d) => d.id), SAVED_REMINDER_DAYS);

    const flush = async () => {
      if (!outbox.length) return;
      const pending = outbox.splice(0, outbox.length);
      // Current links and status at send time.
      const current = await sql<(PlanHistory & { id: number; email: string; manage_token: string; unsubscribe_token: string })[]>`
        select id::int as id, email, manage_token, unsubscribe_token, paddle_subscription_id, billing_status, trial_ends_at, canceled_at from subscribers
        where id = any(${pending.map((o) => o.sub.id)}) and status = 'confirmed' and billing_status = any(${ALERT_STATUSES})`;
      const byId = new Map(current.map((c) => [c.id, c]));
      const chunk = pending.filter((o) => byId.has(o.sub.id));
      if (!chunk.length) return;
      const msgs: OutgoingEmail[] = chunk.map((o) => {
        const c = byId.get(o.sub.id)!;
        const unsubscribeUrl = absoluteUrl(`/alerts/unsubscribe?token=${c.unsubscribe_token}`);
        const oneClick = absoluteUrl(`/api/unsubscribe?token=${c.unsubscribe_token}`);
        return {
          to: c.email,
          ...alertEmail({ groups: withStopLinks(o.groups, c.unsubscribe_token), cv: o.cv, cvMatched: o.cvMatched, reminders: o.reminders, frequency: o.sub.frequency, accountUrl: absoluteUrl(`/alerts/manage?token=${c.unsubscribe_token}`), unsubscribeUrl }),
          headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
          idempotencyKey: o.key,
        };
      });
      // Resend takes one idempotency key per batch: built from each message's key (see alertKey),
      // so a retry can't send twice. If Resend rejects the batch (422), its messages go one by
      // one under their own keys.
      const res = await sendBatch(msgs, () => batchKey("alerts", chunk.map((o) => o.key)));
      sent += res.sent;
      failed += res.failed;
      errors.push(...res.errors);
      // Only subscribers whose email Resend accepted move on; the others stay due.
      const done = chunk.filter((_, j) => res.delivered[j]);
      if (done.length) {
        // Both records of what was sent commit together, or neither does (then the next run
        // builds the same keys again, see alertKey).
        const listed = done.flatMap((o) => {
          const l = alertListing(o.groups, o.cv);
          // The reminded ones too: they were left out of the lists above for it, and must not come as "new" tomorrow.
          return [...l.search, ...l.cv, ...o.reminders].map((j) => [o.sub.id, Number(j.id)] as const);
        });
        const reminded = done.flatMap((o) => o.reminders.map((j) => [o.sub.id, Number(j.id)] as const));
        await transaction(async (tx) => {
          await tx`update saved_searches set last_sent_at = ${now} where subscriber_id = any(${done.map((o) => o.sub.id)})`;
          if (reminded.length) {
            await tx`
              update saved_jobs sj set reminded_at = now()
              from unnest(${reminded.map((x) => x[0])}::bigint[], ${reminded.map((x) => x[1])}::bigint[]) as t(s, j)
              where sj.subscriber_id = t.s and sj.job_id = t.j`;
          }
          // The vacancies these emails listed are never listed again for the same subscriber.
          if (listed.length) {
            await tx`
              insert into alert_jobs_sent (subscriber_id, job_id)
              select t.s, t.j from unnest(${listed.map((x) => x[0])}::bigint[], ${listed.map((x) => x[1])}::bigint[]) as t(s, j)
              where exists (select 1 from jobs where id = t.j) and exists (select 1 from subscribers where id = t.s)
              on conflict do nothing`;
          }
        });
      }
    };

    // Many subscribers share a search and a window (a new search, or one emailed by the same
    // earlier run): each is looked up once per run, at most ALERT_SEARCH_CONCURRENCY at a time.
    type Lookup = { key: string; search: string; since: Date };
    const cache = new Map<string, Promise<{ items: JobListItem[]; total: number }>>();
    const lookup = (l: Lookup) => {
      if (!cache.has(l.key)) {
        const filters = filtersFromQuery(l.search);
        const p = searchJobs({ ...filters, page: undefined, posted: undefined, sort: filters.q ? "relevance" : "newest", listedAfter: l.since, listedUntil: now, excludeDemo: true }, JOBS_PER_SEARCH);
        p.catch(() => {}); // awaited below; this only keeps an early failure from being reported as unhandled
        cache.set(l.key, p);
      }
      return cache.get(l.key)!;
    };
    const windowsFor = (sub: DueRow) => searches.filter((x) => x.subscriber_id === sub.id).map((s) => {
      const firstHours = FIRST_WINDOW_HOURS[sub.frequency] ?? FIRST_WINDOW_HOURS.weekly;
      const maxHours = MAX_WINDOW_HOURS[sub.frequency] ?? MAX_WINDOW_HOURS.weekly;
      const firstWindow = now.getTime() - firstHours * 3_600_000;
      // A new plan's first alert covers its own time (or one normal window), not a week of
      // backlog from before it started.
      const planFloor = sub.plan_started_at ? Math.min(new Date(sub.plan_started_at).getTime(), firstWindow) : 0;
      const since = new Date(Math.max(
        s.last_sent_at ? new Date(s.last_sent_at).getTime() : firstWindow,
        now.getTime() - maxHours * 3_600_000,
        planFloor,
      ));
      return { s, l: { key: `${s.search}|${since.getTime()}`, search: s.search, since } };
    });

    /** A subscriber whose lookup failed: not sent and still due (the next run tries again); everyone else goes ahead. */
    const lookupFailed = (e: unknown) => {
      failed++;
      errors.push(`Search lookup failed: ${(e as Error)?.message ?? String(e)}`);
    };

    // In slices of 100 subscribers (one email batch each): run the slice's searches, then build its emails.
    for (let i = 0; i < due.length; i += 100) {
      const slice = due.slice(i, i + 100).map((sub) => ({ sub, items: windowsFor(sub) }));
      const todo = new Map<string, Lookup>();
      for (const x of slice) for (const { l } of x.items) if (!cache.has(l.key)) todo.set(l.key, l);
      // A failed search is reported below, for each subscriber who has it.
      await mapLimit([...todo.values()], ALERT_SEARCH_CONCURRENCY, async (l) => { try { await lookup(l); } catch { /* reported below */ } });

      for (const { sub, items } of slice) {
        try {
          const groups: AlertGroup[] = [];
          for (const { s, l } of items) {
            const res = await lookup(l);
            const jobs = unsent(sub.id, res.items);
            if (!jobs.length) continue;
            // "See all" opens the search on the site, limited to the last day or week (close to, not exactly, the email's window).
            const posted = sub.frequency === "daily" ? "1" : "7";
            groups.push({
              // The member's name for the alert when it has one.
              label: s.name || s.label || "All new vacancies",
              searchId: s.id,
              url: absoluteUrl(jobsUrl({ ...filtersFromQuery(s.search), page: undefined, sort: undefined, posted })) + "&utm_source=alert&utm_medium=email",
              jobs,
              total: Math.max(jobs.length, res.total - (res.items.length - jobs.length)),
            });
          }
          let cv: AlertGroup | null = null;
          const token = cvTokens.get(sub.id);
          if (token && items.length) {
            // Every open vacancy that fits and no email has listed yet, best first, whenever it was posted: a new CV's
            // matches are mostly in vacancies already open, and matching can finish after the vacancy's own email.
            // The same score as the account page's list, so the email never says "none fits" about one shown there.
            const fits = unsent(sub.id, await cvMatchedJobs(sub.id, { limit: CV_MATCHES_LISTED * 5, minScore: GOOD, excludeDemo: true, toEmail: true }));
            if (fits.length) cv = { label: "Best fits for your CV", url: absoluteUrl("/account/matches"), jobs: fits.slice(0, CV_MATCHES_LISTED), total: fits.length };
          }
          // A saved vacancy in today's reminder isn't listed again below it (and doesn't count as new there).
          const remind = reminders.get(sub.id) ?? [];
          const skip = new Set(remind.map((j) => j.id));
          const keep = (g: AlertGroup): AlertGroup => {
            const jobs = g.jobs.filter((j) => !skip.has(j.id));
            return { ...g, jobs, total: Math.max(jobs.length, g.total - (g.jobs.length - jobs.length)) };
          };
          const kept = groups.map(keep).filter((g) => g.jobs.length);
          const keptCv = cv ? keep(cv) : null;
          const cvKept = keptCv && keptCv.jobs.length ? keptCv : null;
          // Nothing new beyond the reminders: no alert (runSavedReminders then sends the reminder on its own).
          // The reminded vacancies count as listed, so tomorrow's alert doesn't offer them as new.
          if (!kept.length && !cvKept) {
            const reminded = [...new Set([...groups, ...(cv ? [cv] : [])].flatMap((g) => g.jobs.map((j) => j.id)).filter((id) => skip.has(id)))];
            if (reminded.length) {
              await sql`
                insert into alert_jobs_sent (subscriber_id, job_id)
                select ${sub.id}, j from unnest(${reminded}::bigint[]) as t(j) where exists (select 1 from jobs where id = t.j)
                on conflict do nothing`;
            }
            empty++;
            continue;
          }
          outbox.push({ sub, groups: kept, cv: cvKept, cvMatched: cvFresh.has(sub.id) && !cv?.jobs.length, reminders: remind, key: alertKey(sub.id, searches.filter((x) => x.subscriber_id === sub.id)) });
        } catch (e) {
          // Not sent with only some of its searches: that would move every search's window on.
          lookupFailed(e);
        }
      }
      await flush();
    }

    const message = errors.length ? errors.slice(0, 3).join("; ") : null;
    return { status: failed && !sent ? "failed" : "sent", due: due.length, sent, failed, empty, message };
  } finally {
    await releaseLock("digest", holder);
  }
}

/**
 * Premium's deadline reminders on days without an alert: each saved vacancy (not marked applied)
 * that closes within SAVED_REMINDER_DAYS and wasn't in an alert's reminder, in one small email per
 * subscriber. Each vacancy is reminded of once (saved_jobs.reminded_at, written once Resend
 * accepted the email). Runs after runAlerts in the daily job.
 */
export async function runSavedReminders(): Promise<{ sent: number; failed: number }> {
  if (!isEmailConfigured()) return { sent: 0, failed: 0 };
  const holder = `reminders-${Date.now()}`;
  if (!(await acquireLock("digest", holder, 15))) return { sent: 0, failed: 0 };
  try {
    const subs = await sql<{ id: number; email: string; manage_token: string; unsubscribe_token: string }[]>`
      select s.id::int as id, s.email, s.manage_token, s.unsubscribe_token from subscribers s
      where s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES})
        and exists (select 1 from saved_jobs sj where sj.subscriber_id = s.id and sj.reminded_at is null)`;
    if (!subs.length) return { sent: 0, failed: 0 };
    const due = await savedJobsClosingSoon(subs.map((s) => s.id), SAVED_REMINDER_DAYS);
    const chunk = subs.filter((s) => due.get(s.id)?.length);
    let sent = 0, failed = 0;
    for (let i = 0; i < chunk.length; i += 100) {
      const part = chunk.slice(i, i + 100);
      const keys = part.map((s) => `remind:${s.id}:${createHash("sha256").update(due.get(s.id)!.map((j) => j.id).sort().join(",")).digest("hex").slice(0, 32)}`);
      const msgs: OutgoingEmail[] = part.map((s, k) => ({
        to: s.email,
        ...savedReminderEmail({ jobs: due.get(s.id)!, accountUrl: absoluteUrl(`/alerts/manage?token=${s.unsubscribe_token}`), unsubscribeUrl: absoluteUrl(`/alerts/unsubscribe?token=${s.unsubscribe_token}`) }),
        headers: { "List-Unsubscribe": `<${absoluteUrl(`/api/unsubscribe?token=${s.unsubscribe_token}`)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        idempotencyKey: keys[k],
      }));
      const res = await sendBatch(msgs, () => batchKey("reminders", keys));
      sent += res.sent;
      failed += res.failed;
      const done = part.filter((_, j) => res.delivered[j]).flatMap((s) => due.get(s.id)!.map((j) => [s.id, Number(j.id)] as const));
      if (done.length) {
        await sql`
          update saved_jobs sj set reminded_at = now()
          from unnest(${done.map((x) => x[0])}::bigint[], ${done.map((x) => x[1])}::bigint[]) as t(s, j)
          where sj.subscriber_id = t.s and sj.job_id = t.j`;
        // Told about once: no later alert lists them as new.
        await sql`
          insert into alert_jobs_sent (subscriber_id, job_id)
          select t.s, t.j from unnest(${done.map((x) => x[0])}::bigint[], ${done.map((x) => x[1])}::bigint[]) as t(s, j)
          where exists (select 1 from jobs where id = t.j) on conflict do nothing`;
      }
    }
    return { sent, failed };
  } finally {
    await releaseLock("digest", holder);
  }
}

// ── The daily job ────────────────────────────────────────────

type Failed = { failed: string };

export type DailyJobResult = {
  billing: BillingSafetyResult | Failed;
  planEmails: PlanEmailsResult | Failed;
  digest: DigestResult | Failed;
  alerts: AlertsResult | Failed;
  /** One line per task that failed (threw, or sent nothing because everything failed); empty for a good run. */
  failed: string[];
};

/**
 * The daily job (scripts/digest.ts in GitHub Actions, or /api/cron/digest): the billing safety
 * checks first (nothing there depends on email), then the plan emails (trial reminders and
 * confirmation emails are time-critical), the free weekly email (skips itself when this week's was
 * already sent) and the paid alerts. Each task runs on its own: one that throws is recorded on
 * Admin → Overview (Errors to look at) and the next one still runs. Only a run where nothing failed
 * stores the heartbeat (src/lib/heartbeat.ts); the callers fail the run when `failed` isn't empty.
 */
export async function runDailyJob(): Promise<DailyJobResult> {
  const failed: string[] = [];
  const task = async <T>(name: string, fn: () => Promise<T>): Promise<T | Failed> => {
    try {
      return await fn();
    } catch (e) {
      const message = (e as Error)?.message ?? String(e);
      console.error(`${name} failed`, e);
      failed.push(`${name} failed: ${message}`);
      await recordOpsEvent("emails", `${name} failed: ${message}`);
      return { failed: message };
    }
  };

  const billing = await task("Billing safety checks", () => runBillingSafety());
  if ("unconfirmed" in billing) {
    const failedCancels = billing.unconfirmed.failed + billing.cancelRetries.failed;
    if (failedCancels) await recordOpsEvent("emails", `${failedCancels} subscription(s) could not be canceled in Stripe; see Admin → Overview → Billing flags.`);
  }
  // After the billing checks, which end plans whose "canceled" event never arrived: accounts their members asked
  // to have deleted when the plan ends ("Delete my account when my plan ends", src/lib/delete-account.ts).
  await task("Deleting accounts whose plan ended", () => deleteAccountsWhosePlanEnded());
  const planEmails = await task("Plan emails", () => runPlanEmails());
  const digest = await task("Weekly email", () => runDigest());
  // A run that sent nothing because everything failed is shown on Admin → Overview too.
  if ("status" in digest && digest.status === "failed") {
    failed.push(`Weekly email failed: ${digest.message ?? "no details"}`);
    await recordOpsEvent("emails", `Weekly email failed: ${digest.message ?? "no details"}`);
  }
  const alerts = await task("Alerts", () => runAlerts());
  // After the alerts, which carry the day's reminders for the subscribers they reach.
  const reminders = await task("Deadline reminders", () => runSavedReminders());
  if (typeof reminders.failed === "number" && reminders.failed) {
    failed.push(`Deadline reminders: ${reminders.failed} not sent`);
    await recordOpsEvent("emails", `Deadline reminders: ${reminders.failed} not sent`);
  }
  if ("status" in alerts && alerts.status === "failed") {
    failed.push(`Alerts failed: ${alerts.message ?? "no details"}`);
    await recordOpsEvent("emails", `Alerts failed: ${alerts.message ?? "no details"}`);
  }

  // Only a good run counts as the day's run (Admin → Overview, /api/health).
  if (!failed.length && !("failed" in billing)) {
    await recordDailyJob(billing).catch(async (e: Error) => {
      failed.push(`Heartbeat not stored: ${e.message}`);
      await recordOpsEvent("emails", `Daily job heartbeat not stored: ${e.message}`);
    });
  }
  return { billing, planEmails, digest, alerts, failed };
}
