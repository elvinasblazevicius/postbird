/**
 * The matching job (npm run match, in the scheduled GitHub workflow after each import and before
 * the daily emails): vacancies ranked against each Premium subscriber's CV.
 *
 * Our own model (multilingual-e5-small, about 120 MB, open source) runs inside this job. It is
 * installed by the workflow only (npm install --no-save), not in package.json, so the website build
 * never carries it.
 *
 * 1. Each open vacancy is turned into 384 numbers (an "embedding") once, and again when it changes.
 * 2. Each CV likewise, as a whole and in parts of about 1,200 characters, when it is saved or changed.
 * 3. For each CV, every open vacancy is compared:
 *    - with the subscriber's consent and ANTHROPIC_API_KEY set, by the AI (ai.ts): our model picks
 *      the vacancies closest to the CV, the AI screens them and reviews the best, requirement by
 *      requirement, on the CV with contact details removed (redact.ts);
 *    - otherwise by our own model alone (score.ts).
 *    The best are stored in cv_matches.
 */
import { categoryBySlug } from "@/config/categories";
import { ALERT_STATUSES } from "@/lib/billing/statuses";
import { sql, transaction } from "@/lib/db";
import { acquireLock, releaseLock } from "@/lib/feeds/sync";
import { anthropicAi, type Ai, type AiJob } from "./ai";
import { countryByCode } from "@/config/countries";
import type { CvFacts } from "./facts";
import { redactCv } from "./redact";
import { cvParts, dot, experienceEntries, jobPassage, KEEP, scoreMatch, spreadOf } from "./score";

export const MODEL = "Xenova/multilingual-e5-small";
export const DIMS = 384;
/** Matches stored per CV, best first. */
const MAX_MATCHES = 300;
const BATCH = 32;

type Embed = (texts: string[]) => Promise<number[][]>;

/** The model, loaded once per run (about 3 seconds; downloaded on the first run and cached by the workflow). */
export async function loadModel(): Promise<Embed> {
  // A variable, so neither TypeScript nor the website's bundler looks for the package (not installed there).
  const pkg = "@huggingface/transformers";
  const t = await import(/* webpackIgnore: true */ pkg);
  if (process.env.MODEL_CACHE_DIR) t.env.cacheDir = process.env.MODEL_CACHE_DIR;
  const extract = await t.pipeline("feature-extraction", MODEL, { dtype: "q8" });
  return async (texts) => (await extract(texts, { pooling: "mean", normalize: true })).tolist() as number[][];
}

/** How many CVs there are to match (Premium subscribers with one): the workflow skips installing the model when none. */
export async function liveCvCount(): Promise<number> {
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
    where s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES})`;
  return r.n;
}

export type MatchRunResult = {
  jobsEmbedded: number; jobsDropped: number; cvsEmbedded: number; cvsMatched: number; matches: number; ms: number;
  /** AI matching: vacancies screened and reviewed, calls that failed, and the cost in US dollars. */
  ai?: { screened: number; reviewed: number; failed: number; usd: number };
};

/** AI matching settings. */
export const AI = {
  /** Vacancies the AI screens for a CV it hasn't screened anything for yet, then per run. */
  screenFirst: 150, screenPerRun: 60,
  /** Only the vacancies our own model ranks in this top share for the CV are screened. */
  poolShare: 0.3,
  /** Vacancies per screening call. */
  screenBatch: 12,
  /** Screened at least this well: reviewed in full, best first. */
  reviewMin: 60,
  /** Reviews for a new CV, then at most this many a day (each about one US cent). */
  reviewFirst: 30, reviewPerDay: 5,
  /** Calls at once. */
  parallel: 4,
  /** No new AI call after this long into the run (the workflow step stops at 20 minutes). */
  budgetMs: 13 * 60_000,
};

export async function runMatching(opts: { embed?: Embed; ai?: Ai | null; log?: (s: string) => void } = {}): Promise<MatchRunResult | { skipped: string }> {
  const log = opts.log ?? (() => {});
  const holder = `match-${Date.now()}`;
  if (!(await acquireLock("matching", holder, 40))) return { skipped: "Matching is already running." };
  const started = Date.now();
  try {
    const result: MatchRunResult = { jobsEmbedded: 0, jobsDropped: 0, cvsEmbedded: 0, cvsMatched: 0, matches: 0, ms: 0 };
    const cvs = await sql<{ subscriber_id: number }[]>`
      select c.subscriber_id::int as subscriber_id from subscriber_cvs c join subscribers s on s.id = c.subscriber_id
      where s.status = 'confirmed' and s.billing_status = any(${ALERT_STATUSES})`;
    // Vacancies that closed: their numbers are no longer needed.
    const dropped = await sql`
      delete from job_embeddings e using jobs j
      where j.id = e.job_id and (j.status <> 'active' or (j.deadline is not null and j.deadline < (now() at time zone 'utc')::date - 7))`;
    result.jobsDropped = dropped.count;
    // Nothing to match for: no embedding work at all (the first CV starts it).
    if (!cvs.length) { result.ms = Date.now() - started; return result; }

    const embed = opts.embed ?? (await loadModel());

    // 1. Vacancies new or changed since they were embedded.
    for (;;) {
      const todo = await sql<{ id: number; title: string; org: string | null; category: string | null; grade: string | null; text: string | null }[]>`
        select j.id::int as id, j.title, o.name as org, j.category, j.grade, coalesce(j.page_text, j.description_html, j.summary) as text
        from jobs j left join organizations o on o.id = j.organization_id
        left join job_embeddings e on e.job_id = j.id
        where j.status = 'active' and not j.held and not j.is_demo
          and (j.deadline is null or j.deadline >= (now() at time zone 'utc')::date)
          and (e.job_id is null or j.updated_at > e.embedded_at)
        order by j.id
        limit 512`;
      if (!todo.length) break;
      for (let i = 0; i < todo.length; i += BATCH) {
        const batch = todo.slice(i, i + BATCH);
        const vecs = await embed(batch.map((j) => `passage: ${jobPassage({ ...j, category: categoryBySlug(j.category)?.name ?? null })}`));
        await sql`
          insert into job_embeddings ${sql(batch.map((j, k) => ({ job_id: j.id, embedding: vecs[k] })), "job_id", "embedding")}
          on conflict (job_id) do update set embedding = excluded.embedding, embedded_at = now()`;
        result.jobsEmbedded += batch.length;
      }
      log(`Embedded ${result.jobsEmbedded} vacancies`);
      if (todo.length < 512) break;
    }

    // 2. CVs saved or changed since they were embedded.
    const cvTodo = await sql<{ subscriber_id: number; cv_text: string }[]>`
      select subscriber_id::int as subscriber_id, cv_text from subscriber_cvs
      where subscriber_id = any(${cvs.map((c) => c.subscriber_id)}) and (embedded_at is null or updated_at > embedded_at)`;
    for (const cv of cvTodo) {
      const parts = cvParts(cv.cv_text);
      if (!parts.length) continue;
      const vecs = await embed(parts.map((p) => `query: ${p}`));
      const mean = normalize(vecs.reduce((acc, v) => acc.map((x, i) => x + v[i]), new Array(DIMS).fill(0)));
      await sql`
        update subscriber_cvs set embedding = ${[...mean, ...vecs.flat()]}::real[], chunk_count = ${vecs.length}, embedded_at = now()
        where subscriber_id = ${cv.subscriber_id}`;
      result.cvsEmbedded++;
    }

    // 3. Every live CV against every open vacancy.
    const jobs = await sql<{ id: number; title: string; min_education: string | null; min_experience_years: number | null; languages: string[] | null; local_only: boolean | null; country_code: string | null; text: string; embedding: number[] }[]>`
      select j.id::int as id, j.title, j.min_education, j.min_experience_years, j.languages, j.local_only, j.country_code,
             left(regexp_replace(coalesce(j.description_html, j.summary, ''), '<[^>]+>', ' ', 'g'), 4000) as text, e.embedding
      from job_embeddings e join jobs j on j.id = e.job_id
      where j.status = 'active' and not j.held and (j.deadline is null or j.deadline >= (now() at time zone 'utc')::date)`;
    const ready = await sql<{ subscriber_id: number; cv_text: string; facts: CvFacts; embedding: number[]; chunk_count: number; ai_consent_at: Date | null }[]>`
      select subscriber_id::int as subscriber_id, cv_text, facts, embedding, chunk_count, ai_consent_at from subscriber_cvs
      where subscriber_id = any(${cvs.map((c) => c.subscriber_id)}) and embedding is not null`;
    const ai = opts.ai === undefined ? anthropicAi() : opts.ai;
    const aiStats = { screened: 0, reviewed: 0 };
    for (const cv of ready) {
      const v = Float32Array.from(cv.embedding);
      const parts = cv.chunk_count;
      const sims = jobs.map((j) => {
        const whole = dot(v, j.embedding, 0);
        let best = -1;
        for (let k = 1; k <= parts; k++) best = Math.max(best, dot(v, j.embedding, k * DIMS));
        return 0.5 * whole + 0.5 * best;
      });
      let scored: { job_id: number; score: number; reasons: unknown }[];
      if (ai && cv.ai_consent_at) {
        scored = await aiMatches(cv.subscriber_id, redactCv(cv.cv_text), jobs.map((j, i) => ({ id: j.id, sim: sims[i] })), ai, aiStats, started, log);
      } else {
        const spread = spreadOf(sims);
        const entries = experienceEntries(cv.cv_text);
        const facts: CvFacts = { degree: cv.facts?.degree ?? null, years: cv.facts?.years ?? null, languages: cv.facts?.languages ?? [] };
        scored = jobs
          .map((j, i) => ({ job_id: j.id, ...scoreMatch(sims[i], spread, facts, cv.cv_text, j, entries) }))
          .filter((m) => m.score >= KEEP)
          .sort((a, b) => b.score - a.score)
          .slice(0, MAX_MATCHES);
      }
      await transaction(async (tx) => {
        await tx`delete from cv_matches where subscriber_id = ${cv.subscriber_id}`;
        if (scored.length) {
          await tx`
            insert into cv_matches ${tx(scored.map((m) => ({ subscriber_id: cv.subscriber_id, job_id: m.job_id, score: m.score, reasons: tx.json(m.reasons as never) })), "subscriber_id", "job_id", "score", "reasons")}`;
        }
        await tx`update subscriber_cvs set matched_at = now() where subscriber_id = ${cv.subscriber_id}`;
      });
      result.cvsMatched++;
      result.matches += scored.length;
    }
    if (ai && (aiStats.screened || aiStats.reviewed || ai.usage.calls)) {
      result.ai = { ...aiStats, failed: ai.usage.failed, usd: Math.round(ai.usage.usd * 10000) / 10000 };
      log(`AI: ${aiStats.screened} vacancies screened, ${aiStats.reviewed} reviewed, ${ai.usage.failed} failed calls, about $${ai.usage.usd.toFixed(4)}`);
    }
    result.ms = Date.now() - started;
    return result;
  } finally {
    await releaseLock("matching", holder);
  }
}

function normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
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

/**
 * The AI's matches for one CV (`cv`: its text with contact details removed). Our model's
 * similarities pick the vacancies worth screening; the AI screens those it hasn't seen, reviews the
 * best screened, and the reviewed ones that fit are the matches (each vacancy reviewed once per CV;
 * saving a new CV or withdrawing consent starts again, src/lib/matching/cv.ts).
 */
async function aiMatches(subscriberId: number, cv: string, sims: { id: number; sim: number }[], ai: Ai, stats: { screened: number; reviewed: number }, started: number, log: (s: string) => void) {
  const stop = () => Date.now() - started > AI.budgetMs;
  const seen = await sql<{ job_id: number; reviewed_at: Date | null }[]>`
    select job_id::int as job_id, reviewed_at from cv_job_reviews where subscriber_id = ${subscriberId}`;
  const screenedIds = new Set(seen.map((r) => r.job_id));

  // 1. Screen: the closest vacancies by our model, not screened yet, best first.
  const ranked = [...sims].sort((a, b) => b.sim - a.sim).slice(0, Math.ceil(sims.length * AI.poolShare));
  const fresh = ranked.filter((r) => !screenedIds.has(r.id)).slice(0, seen.length ? AI.screenPerRun : AI.screenFirst);
  // A vacancy with almost no text can't be judged by its requirements: left out.
  const toScreen = (await aiJobs(fresh.map((r) => r.id))).filter((j) => j.text.trim().length >= 300);
  const order = new Map(fresh.map((r, i) => [r.id, i]));
  toScreen.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const batches: AiJob[][] = [];
  for (let i = 0; i < toScreen.length; i += AI.screenBatch) batches.push(toScreen.slice(i, i + AI.screenBatch));
  await eachLimited(batches, AI.parallel, stop, async (batch) => {
    const fits = await ai.screen(cv, batch);
    const now = new Date();
    const rows = batch.filter((j) => fits.has(j.id)).map((j) => ({ subscriber_id: subscriberId, job_id: j.id, screen: fits.get(j.id)!, screened_at: now }));
    if (!rows.length) return;
    await sql`
      insert into cv_job_reviews ${sql(rows, "subscriber_id", "job_id", "screen", "screened_at")}
      on conflict (subscriber_id, job_id) do update set screen = excluded.screen, screened_at = excluded.screened_at`;
    stats.screened += rows.length;
  });

  // 2. Review the best screened vacancies still open: many for a new CV, then a few a day.
  const reviewedTotal = seen.filter((r) => r.reviewed_at).length;
  const reviewedToday = seen.filter((r) => r.reviewed_at && r.reviewed_at.getTime() > Date.now() - 86_400_000).length;
  const room = reviewedTotal ? Math.max(0, AI.reviewPerDay - reviewedToday) : AI.reviewFirst;
  if (room > 0) {
    const due = await sql<{ job_id: number }[]>`
      select r.job_id::int as job_id from cv_job_reviews r join jobs j on j.id = r.job_id
      where r.subscriber_id = ${subscriberId} and r.reviewed_at is null and r.screen >= ${AI.reviewMin}
        and j.status = 'active' and not j.held and (j.deadline is null or j.deadline >= (now() at time zone 'utc')::date)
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
  log(`CV ${subscriberId}: AI screened ${stats.screened}, reviewed ${stats.reviewed} so far`);

  // 3. The matches: every reviewed vacancy still open that fits.
  return sql<{ job_id: number; score: number; reasons: unknown }[]>`
    select r.job_id::int as job_id, r.score::int as score, r.reasons from cv_job_reviews r join jobs j on j.id = r.job_id
    where r.subscriber_id = ${subscriberId} and r.score >= ${KEEP}
      and j.status = 'active' and not j.held and (j.deadline is null or j.deadline >= (now() at time zone 'utc')::date)
    order by r.score desc limit ${MAX_MATCHES}`;
}
