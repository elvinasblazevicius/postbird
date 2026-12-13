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
import { countryByCode } from "@/config/countries";
import { ALERT_STATUSES } from "@/lib/billing/statuses";
import { sql, transaction } from "@/lib/db";
import { acquireLock, releaseLock } from "@/lib/feeds/sync";
import { anthropicAi, type Ai, type AiJob } from "./ai";
import { redactCv } from "./redact";
import { addAiSpend, aiMonthlyBudget, aiStatus } from "@/lib/ai-credit";
import { recordOpsEvent } from "@/lib/ops-events";
import { KEEP } from "./score";

/** Matches stored per CV, best first. */
const MAX_MATCHES = 300;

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
  /** Vacancies screened and reviewed, calls that failed, and the cost in US dollars. */
  ai: { screened: number; reviewed: number; failed: number; usd: number };
};

/** How many CVs there are to match (Premium subscribers who agreed to AI matching): the workflow skips the step when none. */
export async function liveCvCount(): Promise<number> {
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
    where s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES}) and c.ai_consent_at is not null`;
  return r.n;
}

/** An open vacancy (as `j`). */
const open = () => sql`j.status = 'active' and not j.held and not j.is_demo and (j.deadline is null or j.deadline >= (now() at time zone 'utc')::date)`;

export async function runMatching(opts: { ai?: Ai | null; log?: (s: string) => void } = {}): Promise<MatchRunResult | { skipped: string }> {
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
  if (overBudget()) {
    await releaseLock("matching", holder);
    await recordOpsEvent("ai", BUDGET_REACHED);
    return { skipped: `This month's AI budget of $${budget} is used up.` };
  }
  try {
    // CVs without consent (or whose plan ended) have no matches.
    await sql`
      delete from cv_matches m where not exists (
        select 1 from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
        where c.subscriber_id = m.subscriber_id and c.ai_consent_at is not null and s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES}))`;
    // New and changed CVs first.
    const cvs = await sql<{ subscriber_id: number; cv_text: string }[]>`
      select c.subscriber_id::int as subscriber_id, c.cv_text from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
      where s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES}) and c.ai_consent_at is not null
      order by (c.matched_at is null or c.matched_at < c.updated_at) desc, c.matched_at nulls first`;
    let cvsMatched = 0, matches = 0;
    for (const cv of cvs) {
      if (stop()) break;
      const { rows: scored, done } = await matchCv(cv.subscriber_id, redactCv(cv.cv_text), ai, stats, stop);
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
    }
    const result: MatchRunResult = { cvsMatched, matches, ms: Date.now() - started, ai: { ...stats, failed: ai.usage.failed, usd: Math.round(ai.usage.usd * 10000) / 10000 } };
    if (overBudget()) await recordOpsEvent("ai", BUDGET_REACHED);
    log(`AI: ${stats.screened} vacancies screened, ${stats.reviewed} reviewed, ${ai.usage.failed} failed calls, about $${ai.usage.usd.toFixed(4)}`);
    return result;
  } finally {
    // This month's Claude spend, for the admin page's budget warning (src/lib/ai-credit.ts), also when a run stops part-way.
    await addAiSpend("claude", ai.usage.usd, ai.usage.calls);
    await releaseLock("matching", holder);
  }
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
           coalesce(j.page_text, regexp_replace(coalesce(j.description_html, j.summary, ''), '<[^>]+>', ' ', 'g'), '') as text
    from jobs j left join organizations o on o.id = j.organization_id where j.id = any(${ids})`;
  return rows.map((r) => {
    const country = countryByCode(r.country_code)?.name ?? null;
    const place = [r.city, country].filter(Boolean).join(", ") || r.location_text;
    return { id: r.id, title: r.title, org: r.org, place, grade: r.grade, nationalsOnly: Boolean(r.local_only), deadline: r.deadline, text: r.text.replace(/&[a-z#0-9]+;/gi, " ") };
  });
}

/** The matches, and whether every open vacancy has been screened. */
type Scored = { rows: { job_id: number; score: number; reasons: unknown }[]; done: boolean };

/** Screens, reviews and returns the matches of one CV (`cv`: its text with contact details removed). */
async function matchCv(subscriberId: number, cv: string, ai: Ai, stats: { screened: number; reviewed: number }, stop: () => boolean): Promise<Scored> {
  // 1. Screen every open vacancy not screened yet for this CV, newest first.
  const todo = await sql<{ id: number }[]>`
    select j.id::int as id from jobs j
    where ${open()} and length(coalesce(j.page_text, j.description_html, j.summary, '')) >= ${AI.minText}
      and not exists (select 1 from cv_job_reviews r where r.subscriber_id = ${subscriberId} and r.job_id = j.id
                      and (r.screen is not null or r.screened_at > now() - make_interval(hours => ${AI.retryFailedHours})))
    order by j.first_seen_at desc`;
  const chunk = AI.screenBatch * AI.parallel;
  for (let i = 0; i < todo.length && !stop(); i += chunk) {
    const jobs = (await aiJobs(todo.slice(i, i + chunk).map((r) => r.id))).filter((j) => j.text.trim().length >= AI.minText);
    const batches: AiJob[][] = [];
    for (let k = 0; k < jobs.length; k += AI.screenBatch) batches.push(jobs.slice(k, k + AI.screenBatch));
    await eachLimited(batches, AI.parallel, stop, async (batch) => {
      const fits = await ai.screen(cv, batch);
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
  const [left] = await sql<{ n: number }[]>`
    select count(*)::int as n from jobs j
    where ${open()} and length(coalesce(j.page_text, j.description_html, j.summary, '')) >= ${AI.minText}
      and not exists (select 1 from cv_job_reviews r where r.subscriber_id = ${subscriberId} and r.job_id = j.id
                      and (r.screen is not null or r.screened_at > now() - make_interval(hours => ${AI.retryFailedHours})))`;

  // 2. Review the best screened vacancies still open: many for a new CV, then a few a day.
  const [done] = await sql<{ total: number; today: number }[]>`
    select count(*) filter (where reviewed_at is not null)::int as total,
           count(*) filter (where reviewed_at > now() - interval '1 day')::int as today
    from cv_job_reviews where subscriber_id = ${subscriberId}`;
  const room = done.total ? Math.max(0, AI.reviewPerDay - done.today) : AI.reviewFirst;
  if (room > 0 && !stop()) {
    const due = await sql<{ job_id: number }[]>`
      select r.job_id::int as job_id from cv_job_reviews r join jobs j on j.id = r.job_id
      where r.subscriber_id = ${subscriberId} and r.reviewed_at is null and r.screen >= ${AI.reviewMin} and ${open()}
      order by r.screen desc, j.first_seen_at desc limit ${room}`;
    await eachLimited(await aiJobs(due.map((d) => d.job_id)), AI.parallel, stop, async (job) => {
      const review = await ai.review(cv, job);
      // A failed review isn't tried again for this CV (the cost of a call that keeps failing).
      await sql`
        update cv_job_reviews set score = ${review?.score ?? null}, reasons = ${review ? sql.json(review.reasons as never) : null}, reviewed_at = now()
        where subscriber_id = ${subscriberId} and job_id = ${job.id}`;
      if (review) stats.reviewed++;
    });
  }

  // 3. The matches: every reviewed vacancy still open that fits.
  const rows = await sql<{ job_id: number; score: number; reasons: unknown }[]>`
    select r.job_id::int as job_id, r.score::int as score, r.reasons from cv_job_reviews r join jobs j on j.id = r.job_id
    where r.subscriber_id = ${subscriberId} and r.score >= ${KEEP} and ${open()}
    order by r.score desc limit ${MAX_MATCHES}`;
  return { rows: [...rows], done: left.n === 0 };
}
