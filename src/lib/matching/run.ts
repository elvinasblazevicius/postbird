/**
 * The matching job (npm run match, in the scheduled GitHub workflow after each import and before
 * the daily emails): open vacancies compared with each Premium subscriber's CV by AI (ai.ts), for
 * subscribers who agreed to it (subscriber_cvs.ai_consent_at). The AI reads the CV with contact and
 * identity details removed (redact.ts).
 *
 * For each CV:
 * 1. Screen: every open vacancy the AI hasn't screened for this CV yet (all of them for a new CV,
 *    then the new ones), a dozen at a time, newest first.
 * 2. Review: the best screened vacancies, one at a time, requirement by requirement: many for a
 *    new CV, then a few a day.
 * 3. The reviewed vacancies still open that fit are stored in cv_matches, best first.
 * Each vacancy is screened and reviewed once per CV; a new CV or consent withdrawn starts again
 * (cv.ts). Without consent a CV has no matches.
 */
import { OPEN_DAY_ZONE } from "@/lib/open-day";
import { countryByCode } from "@/config/countries";
import { ALERT_STATUSES } from "@/lib/billing/statuses";
import { sql, transaction } from "@/lib/db";
import { acquireLock, releaseLock } from "@/lib/feeds/sync";
import { anthropicAi, type Ai, type AiJob } from "./ai";
import { redactCv } from "./redact";
import { addAiSpend, addFreeCheckSpend, aiMonthlyBudget, aiStatus, freeCheckMonthUsd } from "@/lib/ai-credit";
import { recordOpsEvent } from "@/lib/ops-events";
import { FREE_CHECK, freeCheckJobIds } from "./free-check";
import { KEEP, MAX_CV_MATCHES } from "./score";
import { cvMatchScope, filtersFromQuery } from "@/lib/jobs";

/** The owner's warning on Admin → Overview once the month's AI budget stops CV matching. */
export const BUDGET_REACHED = "This month's AI budget is used up, so CV matching has stopped until next month. To continue now, raise AI_MONTHLY_BUDGET_USD (a repository variable on GitHub, and the same value on Netlify) above this month's spend.";

/** AI matching settings. */
export const AI = {
  /** Vacancies per screening call, and calls at once. */
  screenBatch: 12, parallel: 6,
  /** A vacancy with less text than this can't be judged by its requirements: left out. */
  minText: 300,
  /** Screened at least this well: reviewed in full, best first. */
  reviewMin: 60,
  /** Reviews for a new CV, then at most this many a day (each about one US cent). */
  reviewFirst: 30, reviewPerDay: 5,
  /** No new AI call after this long into the run (the workflow step stops at 20 minutes). */
  budgetMs: 14 * 60_000,
  /** A screening call that failed is tried again for its vacancies after this long, not at every run. */
  retryFailedHours: 24,
};

export type MatchRunResult = {
  cvsMatched: number; matches: number; ms: number;
  /** Free CV checks finished in this run (free-check.ts). */
  freeChecks?: number;
  /** Vacancies screened and reviewed, calls that failed, and the cost in US dollars. */
  ai: { screened: number; reviewed: number; failed: number; usd: number };
};

/** How many CVs there are to match (Premium subscribers who agreed to AI matching, and free checks waiting): the workflow skips the step when none. */
export async function liveCvCount(): Promise<number> {
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
    where s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES}) and c.ai_consent_at is not null`;
  // Before migration 062 there are none (the column doesn't exist yet).
  const waiting = await sql<{ n: number }[]>`
    select count(*)::int as n from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
    where ${freeCheckWaiting()}`.catch(() => [{ n: 0 }]);
  return r.n + waiting[0].n;
}

/** A free CV check that was asked for and hasn't run yet (as subscriber `s` and CV `c`): confirmed, no plan, agreed to AI matching. */
const freeCheckWaiting = () => sql`
  s.status = 'confirmed' and s.free_cv_check_at is not null and s.free_cv_check_done_at is null
  and s.billing_status = 'none' and c.ai_consent_at is not null`;

/** An open vacancy (as `j`). */
const open = () => sql`j.status = 'active' and not j.held and not j.is_demo and (j.deadline is null or j.deadline >= (now() at time zone ${OPEN_DAY_ZONE})::date)`;

/**
 * The text the AI reads of a vacancy (as `j`): the employer's page, or the feed's description without its HTML.
 */
const aiText = () => sql`regexp_replace(coalesce(j.page_text, regexp_replace(coalesce(j.description_html, j.summary, ''), '<[^>]+>', ' ', 'g')), '&[a-z#0-9]+;', ' ', 'gi')`;

/**
 * Whether a vacancy (as `j`) has enough text to be judged, runs of spaces counting as one. Its first 3,000 characters
 * nearly always answer that; only when they don't is the whole text cleaned (over thousands of vacancies that took
 * seconds, near the database's time limit). What asks "which are still to screen" and "is anything left" is this one
 * test, so they can never disagree.
 */
const enoughText = () => {
  // Tags only in the feed's HTML: in the page's plain text a "<" is a "<" ("< 12 months").
  const raw = (max: number) => sql`coalesce(left(j.page_text, ${max}::int), regexp_replace(left(coalesce(j.description_html, j.summary, ''), ${max}::int), '<[^>]*(>|$)', ' ', 'g'))`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a piece of a query
  const chars = (part: any) => sql`length(btrim(regexp_replace(regexp_replace(${part}, '&[a-z#0-9]+;', ' ', 'gi'), '[[:space:]]+', ' ', 'g')))`;
  return sql`(${chars(raw(3000))} >= ${AI.minText} or (length(coalesce(j.page_text, j.description_html, j.summary, '')) > 3000 and ${chars(raw(2_000_000))} >= ${AI.minText}))`;
};

/**
 * `onFreeCheckDone`: called for each free check that finished (the "your check is ready" email, set by
 * scripts/match.ts; a failure there never stops matching).
 */
export async function runMatching(opts: { ai?: Ai | null; log?: (s: string) => void; onFreeCheckDone?: (subscriberId: number) => Promise<void> } = {}): Promise<MatchRunResult | { skipped: string }> {
  const log = opts.log ?? (() => {});
  const ai = opts.ai === undefined ? anthropicAi() : opts.ai;
  if (!ai) return { skipped: "AI matching needs ANTHROPIC_API_KEY." };
  const holder = `match-${Date.now()}`;
  if (!(await acquireLock("matching", holder, 40))) return { skipped: "Matching is already running." };
  const started = Date.now();
  // The month's budget (AI_MONTHLY_BUDGET_USD) is a hard stop, not only a warning: no new AI call once this
  // month's spend, with this run's so far, reaches it. Matching picks up again next month or with a higher budget.
  const budget = aiMonthlyBudget();
  const spentBefore = (await aiStatus()).claudeMonthUsd;
  const overBudget = () => spentBefore + ai.usage.usd >= budget;
  const stop = () => Date.now() - started > AI.budgetMs || overBudget();
  const stats = { screened: 0, reviewed: 0 };
  // The spend is written down after each CV, not only at the end: a run stopped from outside (the
  // workflow's time limit) would otherwise leave the month's total, and so the budget stop, short.
  const noted = { usd: 0, calls: 0 };
  const noteSpend = async () => {
    await addAiSpend("claude", ai.usage.usd - noted.usd, ai.usage.calls - noted.calls);
    noted.usd = ai.usage.usd;
    noted.calls = ai.usage.calls;
  };
  if (overBudget()) {
    await releaseLock("matching", holder);
    await recordOpsEvent("ai", BUDGET_REACHED);
    return { skipped: `This month's AI budget of $${budget} is used up.` };
  }
  try {
    // Before the members' CVs: someone who started a plan during a free check is matched as a member from now on.
    await closeFreeChecksOfMembers().catch((e: Error) => {
      if (!/free_cv_check/.test(e.message)) throw e; // before migration 062: nothing to close
    });
    // CVs without consent (or whose plan ended) have no matches; a free check's result stays while its CV does.
    await sql`
      -- Only someone without a plan now: an ex-member's member matches go as before, free check or not.
      with free_checkers as (
        select s.id from subscribers s join subscriber_cvs c on c.subscriber_id = s.id
        where s.free_cv_check_at is not null and c.ai_consent_at is not null and s.billing_status = 'none')
      delete from cv_matches m where not exists (
        select 1 from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
        where c.subscriber_id = m.subscriber_id and c.ai_consent_at is not null and s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES}))
        and m.subscriber_id not in (select id from free_checkers)`.catch(async (e: Error) => {
      // Before migration 062 (no free checks yet): the rule as it was.
      if (!/free_cv_check_at/.test(e.message)) throw e;
      await sql`
        delete from cv_matches m where not exists (
          select 1 from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
          where c.subscriber_id = m.subscriber_id and c.ai_consent_at is not null and s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES}))`;
    });
    // New and changed CVs first.
    const cvs = await sql<{ subscriber_id: number; cv_text: string }[]>`
      select c.subscriber_id::int as subscriber_id, c.cv_text from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
      where s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES}) and c.ai_consent_at is not null
      order by (c.matched_at is null or c.matched_at < c.updated_at) desc, c.matched_at nulls first`;
    let cvsMatched = 0, matches = 0;
    let aiDown = false;
    let failedCvs = 0;
    for (const cv of cvs) {
      if (stop()) break;
      // One CV's failure (a slow query) never stops the others' matching; its own is tried again at the next run.
      const one = await matchCv(cv.subscriber_id, redactCv(cv.cv_text), ai, stats, stop).catch((e: Error) => {
        log(`CV ${cv.subscriber_id}: skipped this run (${e.message})`);
        failedCvs++;
        return null;
      });
      if (!one) { await noteSpend(); continue; }
      const { rows: scored, done, broken } = one;
      await transaction(async (tx) => {
        await tx`delete from cv_matches where subscriber_id = ${cv.subscriber_id}`;
        if (scored.length) {
          await tx`
            insert into cv_matches ${tx(scored.map((m) => ({ subscriber_id: cv.subscriber_id, job_id: m.job_id, score: m.score, reasons: tx.json(m.reasons as never) })), "subscriber_id", "job_id", "score", "reasons")}`;
        }
        // Matched only once everything open has been screened: until then the account says "being matched".
        if (done) await tx`update subscriber_cvs set matched_at = now() where subscriber_id = ${cv.subscriber_id}`;
      });
      log(`CV ${cv.subscriber_id}: ${scored.length} matches${done ? "" : " (screening continues next run)"}`);
      cvsMatched++;
      matches += scored.length;
      await noteSpend();
      if (broken) {
        log("The AI service refused or failed a call: stopping this run; the next one tries again.");
        aiDown = true;
        break;
      }
    }
    // Every CV failing is a fault to hear about, not a quiet run.
    if (failedCvs && !cvsMatched) throw new Error(`CV matching failed for all ${failedCvs} CVs`);
    // Free CV checks, after the members' CVs (free-check.ts). A problem here never fails the members' matching.
    let freeChecks = 0;
    try {
      if (!aiDown) freeChecks = await runFreeChecks(ai, stats, stop, { budget, noteSpend, log, onDone: opts.onFreeCheckDone });
    } catch (e) {
      log(`Free CV checks skipped: ${(e as Error).message}`);
    }
    const result: MatchRunResult = { cvsMatched, matches, freeChecks, ms: Date.now() - started, ai: { ...stats, failed: ai.usage.failed, usd: Math.round(ai.usage.usd * 10000) / 10000 } };
    if (overBudget()) await recordOpsEvent("ai", BUDGET_REACHED);
    log(`AI: ${stats.screened} vacancies screened, ${stats.reviewed} reviewed, ${ai.usage.failed} failed calls, about $${ai.usage.usd.toFixed(4)}`);
    return result;
  } finally {
    // This month's Claude spend, for the admin page's budget warning (src/lib/ai-credit.ts), also when a run stops part-way.
    await noteSpend();
    await releaseLock("matching", holder);
  }
}

/**
 * Someone who started a plan while their free CV check was waiting is matched as a member: the check is closed,
 * the page shows "being matched" again, and a free review whose answer couldn't be used gets the member's try.
 */
async function closeFreeChecksOfMembers(): Promise<void> {
  await sql`
    with closed as (
      update subscribers set free_cv_check_done_at = now()
      where free_cv_check_at is not null and free_cv_check_done_at is null and billing_status = any(${ALERT_STATUSES})
      returning id),
    cvs as (update subscriber_cvs set matched_at = null where subscriber_id in (select id from closed))
    update cv_job_reviews set reviewed_at = null where subscriber_id in (select id from closed) and score is null and reviewed_at is not null`;
}

/**
 * The free CV checks waiting (free-check.ts), oldest first: each CV is compared with the vacancies for its
 * owner's saved searches only, its best few are reviewed, and the result is stored like a member's matches.
 * They stop, until next month, once they have used their share of the month's budget. Returns how many finished.
 */
async function runFreeChecks(
  ai: Ai,
  stats: { screened: number; reviewed: number },
  stop: () => boolean,
  ctx: { budget: number; noteSpend: () => Promise<void>; log: (s: string) => void; onDone?: (subscriberId: number) => Promise<void> },
): Promise<number> {
  // (Whether a check is offered is the site's question, FREE_CHECK.enabled; one that was asked for is always run.)
  const waiting = await sql<{ subscriber_id: number; cv_text: string; stale: boolean }[]>`
    select c.subscriber_id::int as subscriber_id, c.cv_text, s.free_cv_check_at < now() - make_interval(days => ${FREE_CHECK.giveUpDays}) as stale
    from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
    where ${freeCheckWaiting()} order by s.free_cv_check_at`;
  if (!waiting.length) return 0;
  const share = ctx.budget * FREE_CHECK.budgetShare;
  const freeBefore = await freeCheckMonthUsd();
  const start = { usd: ai.usage.usd, calls: ai.usage.calls };
  const noted = { ...start };
  const freeSpent = () => freeBefore + (ai.usage.usd - start.usd);
  const stopFree = () => stop() || freeSpent() >= share;
  let finished = 0;
  for (const cv of waiting) {
    if (stopFree()) break;
    const ids = await freeCheckJobIds(cv.subscriber_id);
    // One check's failure never keeps the later ones waiting; it is tried again at the next run.
    const one = await matchCv(cv.subscriber_id, redactCv(cv.cv_text), ai, stats, stopFree, { ids, reviews: FREE_CHECK.reviews, stale: cv.stale })
      .catch((e: Error) => { ctx.log(`Free check ${cv.subscriber_id}: skipped this run (${e.message})`); return null; });
    if (!one) continue;
    const { rows, done, broken } = one;
    // Days of trying gave nothing at all (nothing could be rated): the check is given back, not used up.
    if (done && cv.stale && !rows.length) {
      const [rated] = await sql<{ n: number }[]>`select count(*)::int as n from cv_job_reviews where subscriber_id = ${cv.subscriber_id} and job_id = any(${ids}) and screen is not null`;
      if (!rated.n) {
        await sql`update subscribers set free_cv_check_at = null where id = ${cv.subscriber_id} and free_cv_check_done_at is null`;
        ctx.log(`Free check ${cv.subscriber_id}: nothing could be rated in ${FREE_CHECK.giveUpDays} days; given back`);
        continue;
      }
    }
    await transaction(async (tx) => {
      await tx`delete from cv_matches where subscriber_id = ${cv.subscriber_id}`;
      if (rows.length) {
        await tx`
          insert into cv_matches ${tx(rows.map((m) => ({ subscriber_id: cv.subscriber_id, job_id: m.job_id, score: m.score, reasons: tx.json(m.reasons as never) })), "subscriber_id", "job_id", "score", "reasons")}`;
      }
      if (done) {
        await tx`update subscriber_cvs set matched_at = now() where subscriber_id = ${cv.subscriber_id}`;
        // The vacancies actually compared (one with too little text to judge is never screened), not the ones picked.
        await tx`
          update subscribers set free_cv_check_done_at = now(),
            free_cv_check_count = (select count(*) from cv_job_reviews r where r.subscriber_id = ${cv.subscriber_id} and r.job_id = any(${ids}) and r.screen is not null)
          where id = ${cv.subscriber_id}`;
      }
    });
    await addFreeCheckSpend(ai.usage.usd - noted.usd, ai.usage.calls - noted.calls);
    noted.usd = ai.usage.usd;
    noted.calls = ai.usage.calls;
    await ctx.noteSpend();
    ctx.log(`Free check ${cv.subscriber_id}: ${ids.length} vacancies${done ? `, ${rows.length} shown` : " (continues next run)"}`);
    if (done) {
      finished++;
      await ctx.onDone?.(cv.subscriber_id).catch((e: Error) => ctx.log(`Free check ${cv.subscriber_id}: email not sent (${e.message})`));
    }
    if (broken) break;
  }
  return finished;
}

/** `fn` over `items`, `n` at a time, starting no new item once `stop()` says so. */
async function eachLimited<T>(items: T[], n: number, stop: () => boolean, fn: (x: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
    for (let x = queue.shift(); x !== undefined && !stop(); x = queue.shift()) await fn(x);
  }));
}

/** What the AI reads of each vacancy: its details and its text (the employer's page, or the feed's description). */
async function aiJobs(ids: number[]): Promise<AiJob[]> {
  if (!ids.length) return [];
  const rows = await sql<{ id: number; title: string; org: string | null; city: string | null; location_text: string | null; country_code: string | null; grade: string | null; local_only: boolean | null; deadline: string | null; text: string }[]>`
    select j.id::int as id, j.title, o.name as org, j.city, j.location_text, j.country_code, j.grade, j.local_only, j.deadline::text as deadline,
           ${aiText()} as text
    from jobs j left join organizations o on o.id = j.organization_id where j.id = any(${ids})`;
  return rows.map((r) => {
    const country = countryByCode(r.country_code)?.name ?? null;
    const place = [r.city, country].filter(Boolean).join(", ") || r.location_text;
    return { id: r.id, title: r.title, org: r.org, place, grade: r.grade, nationalsOnly: Boolean(r.local_only), deadline: r.deadline, text: r.text };
  });
}

/**
 * The matches, and whether every open vacancy has been screened. `broken`: an AI call failed outright
 * (the service down, or no credit): nothing was noted for it, so it is tried again at the next run,
 * and the run stops here instead of failing the same way for every CV.
 */
type Scored = { rows: { job_id: number; score: number; reasons: unknown }[]; done: boolean; broken: boolean };

/** The vacancies a member's CV is matched against, from their saved searches and their "anywhere" choice. */
async function memberCvScope(subscriberId: number) {
  const [rows, [sub]] = await Promise.all([
    sql<{ search: string }[]>`select search from saved_searches where subscriber_id = ${subscriberId}`,
    // Before migration 065 is applied (the scheduled jobs run main's code minutes before it), as if not chosen.
    sql<{ anywhere: boolean }[]>`select coalesce(cv_match_anywhere, false) as anywhere from subscribers where id = ${subscriberId}`.catch(() => [{ anywhere: false }]),
  ]);
  return { cond: cvMatchScope(rows.map((r) => filtersFromQuery(r.search)), sub?.anywhere ?? false) };
}

/**
 * Screens, reviews and returns the matches of one CV (`cv`: its text with contact details removed).
 * `scope` (a free check): only these vacancies, `reviews` of them reviewed in all (the best screened,
 * however well they fit), and every reviewed one is returned, so the person sees what is missing too.
 */
async function matchCv(subscriberId: number, cv: string, ai: Ai, stats: { screened: number; reviewed: number }, stop: () => boolean, scope?: { ids: number[]; reviews: number; stale: boolean }): Promise<Scored> {
  // A member's CV is matched only against the vacancies their saved searches point to (cvMatchScope: places,
  // Hide choices, no local-only posts elsewhere); a free check has its own list of vacancies.
  // (Wrapped in an object: a query fragment is "thenable", so awaiting it directly would run it.)
  const member = scope ? null : await memberCvScope(subscriberId);
  const inScope = () => (scope ? sql`and j.id = any(${scope.ids})` : sql`and ${member!.cond}`);
  // The AI service was unavailable for a call (ai.usage.outage; a call refused for its content is not that).
  let broken = false;
  const halt = () => stop() || broken;
  // 1. Screen every open vacancy not screened yet for this CV, newest first.
  const todo = await sql<{ id: number }[]>`
    with unscreened as materialized (
      select j.id::int as id, j.first_seen_at, j.page_text, j.description_html, j.summary from jobs j
      where ${open()} ${inScope()}
        and not exists (select 1 from cv_job_reviews r where r.subscriber_id = ${subscriberId} and r.job_id = j.id
                        and (r.screen is not null or r.screened_at > now() - make_interval(hours => ${AI.retryFailedHours}))))
    select id from unscreened j where ${enoughText()} order by first_seen_at desc`;
  const chunk = AI.screenBatch * AI.parallel;
  for (let i = 0; i < todo.length && !halt(); i += chunk) {
    const jobs = await aiJobs(todo.slice(i, i + chunk).map((r) => r.id));
    const batches: AiJob[][] = [];
    for (let k = 0; k < jobs.length; k += AI.screenBatch) batches.push(jobs.slice(k, k + AI.screenBatch));
    await eachLimited(batches, AI.parallel, halt, async (batch) => {
      const outageBefore = ai.usage.outage ?? 0;
      const fits = await ai.screen(cv, batch);
      // The service was unavailable (nothing was paid for): its vacancies are noted nowhere and wait for the next run.
      if (!fits.size && (ai.usage.outage ?? 0) > outageBefore) {
        broken = true;
        return;
      }
      const now = new Date();
      // A vacancy the answer left out (or a whole call that failed) is noted without a rating, and tried again
      // only after AI.retryFailedHours: otherwise every run (many a day) would pay for the same failing call.
      const rows = batch.map((j) => ({ subscriber_id: subscriberId, job_id: j.id, screen: fits.get(j.id) ?? null, screened_at: now }));
      await sql`
        insert into cv_job_reviews ${sql(rows, "subscriber_id", "job_id", "screen", "screened_at")}
        on conflict (subscriber_id, job_id) do update set screen = excluded.screen, screened_at = excluded.screened_at`;
      stats.screened += rows.filter((r) => r.screen !== null).length;
    });
  }
  // Still to screen. For a member, one that failed waits a day and doesn't count meanwhile; a free check
  // waits for every one of its vacancies to be rated (or gives up, `scope.stale`), so its best few are the best.
  const [left] = await sql<{ n: number }[]>`
    with unscreened as materialized (
      select j.page_text, j.description_html, j.summary from jobs j
      where ${open()} ${inScope()}
        and not exists (select 1 from cv_job_reviews r where r.subscriber_id = ${subscriberId} and r.job_id = j.id
                        and (r.screen is not null or (${!scope} and r.screened_at > now() - make_interval(hours => ${AI.retryFailedHours})))))
    select count(*)::int as n from unscreened j where ${enoughText()}`;

  // 2. Review the best screened vacancies still open: many for a new CV, then a few a day.
  const [done] = await sql<{ total: number; today: number; good: number; had_free: boolean }[]>`
    select count(*) filter (where r.reviewed_at is not null)::int as total,
           count(*) filter (where r.reviewed_at > now() - interval '1 day')::int as today,
           count(*) filter (where r.score is not null and r.job_id = any(${scope?.ids ?? []}))::int as good,
           coalesce((select free_cv_check_at is not null from subscribers where id = ${subscriberId}), false) as had_free
    from cv_job_reviews r where r.subscriber_id = ${subscriberId}`;
  // A member gets many reviews the first day (counting the few of a free CV check they had before), then a few a day.
  const firstDay = !done.total || (done.had_free && done.total <= FREE_CHECK.reviews);
  const room = scope ? Math.max(0, scope.reviews - done.good) : firstDay ? Math.max(0, AI.reviewFirst - done.total) : Math.max(0, AI.reviewPerDay - done.today);
  // A free check reviews its best few whatever their screening score, once screening is complete (so they are the best
  // of all); a review whose answer couldn't be used is tried again a day later.
  let reviewsLeft = 0;
  if (room > 0 && !halt() && (!scope || left.n === 0 || scope.stale)) {
    const due = await sql<{ job_id: number }[]>`
      select r.job_id::int as job_id from cv_job_reviews r join jobs j on j.id = r.job_id
      where r.subscriber_id = ${subscriberId} and ${open()} ${inScope()}
        and ${scope
          ? sql`r.screen is not null and r.score is null and (r.reviewed_at is null or r.reviewed_at < now() - make_interval(hours => ${AI.retryFailedHours}))`
          : sql`r.reviewed_at is null and r.screen >= ${AI.reviewMin}`}
      order by r.screen desc, j.first_seen_at desc limit ${room}`;
    reviewsLeft = due.length;
    await eachLimited(await aiJobs(due.map((d) => d.job_id)), AI.parallel, halt, async (job) => {
      const outageBefore = ai.usage.outage ?? 0;
      const review = await ai.review(cv, job);
      // The service was unavailable: left for the next run, like a screening call.
      if (!review && (ai.usage.outage ?? 0) > outageBefore) {
        broken = true;
        return;
      }
      // A review whose answer couldn't be used isn't tried again for this CV (the cost of a call that keeps failing).
      await sql`
        update cv_job_reviews set score = ${review?.score ?? null}, reasons = ${review ? sql.json(review.reasons as never) : null}, reviewed_at = now()
        where subscriber_id = ${subscriberId} and job_id = ${job.id}`;
      if (review) {
        stats.reviewed++;
        reviewsLeft--;
      }
    });
  }

  // 3. The matches: every reviewed vacancy still open that fits.
  const rows = await sql<{ job_id: number; score: number; reasons: unknown }[]>`
    select r.job_id::int as job_id, r.score::int as score, r.reasons from cv_job_reviews r join jobs j on j.id = r.job_id
    where r.subscriber_id = ${subscriberId} and r.score >= ${scope ? 0 : KEEP} and ${open()} ${inScope()}
    order by r.score desc limit ${scope ? scope.reviews : MAX_CV_MATCHES}`;
  if (!scope) return { rows: [...rows], done: !broken && left.n === 0, broken };
  // A free check is done once every vacancy is rated and its best few reviewed (as many as were rated), or, after
  // days of trying (`stale`), with what it has.
  const [rated] = await sql<{ n: number }[]>`select count(*)::int as n from cv_job_reviews where subscriber_id = ${subscriberId} and job_id = any(${scope.ids}) and screen is not null`;
  const complete = left.n === 0 && rows.length >= Math.min(scope.reviews, rated.n) && reviewsLeft === 0;
  return { rows: [...rows], done: !broken && (complete || scope.stale), broken };
}
