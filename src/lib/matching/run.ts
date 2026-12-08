/**
 * The matching job (npm run match, in the scheduled GitHub workflow after each import and before
 * the daily emails): vacancies ranked against each Premium subscriber's CV.
 *
 * Privacy: CVs never leave 193 Flags. The model (multilingual-e5-small, about 120 MB, open source)
 * runs inside this job; nothing is sent to an AI service. It is installed by the workflow only
 * (npm install --no-save), not in package.json, so the website build never carries it.
 *
 * 1. Each open vacancy is turned into 384 numbers (an "embedding") once, and again when it changes.
 * 2. Each CV likewise, as a whole and in parts of about 1,200 characters, when it is saved or changed.
 * 3. For each CV, every open vacancy is scored (score.ts) and the best are stored in cv_matches.
 */
import { categoryBySlug } from "@/config/categories";
import { ALERT_STATUSES } from "@/lib/billing/statuses";
import { sql, transaction } from "@/lib/db";
import { acquireLock, releaseLock } from "@/lib/feeds/sync";
import type { CvFacts } from "./facts";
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

export type MatchRunResult = { jobsEmbedded: number; jobsDropped: number; cvsEmbedded: number; cvsMatched: number; matches: number; ms: number };

export async function runMatching(opts: { embed?: Embed; log?: (s: string) => void } = {}): Promise<MatchRunResult | { skipped: string }> {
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
        select j.id::int as id, j.title, o.name as org, j.category, j.grade, coalesce(j.description_html, j.summary) as text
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
    const ready = await sql<{ subscriber_id: number; cv_text: string; facts: CvFacts; embedding: number[]; chunk_count: number }[]>`
      select subscriber_id::int as subscriber_id, cv_text, facts, embedding, chunk_count from subscriber_cvs
      where subscriber_id = any(${cvs.map((c) => c.subscriber_id)}) and embedding is not null`;
    for (const cv of ready) {
      const v = Float32Array.from(cv.embedding);
      const parts = cv.chunk_count;
      const sims = jobs.map((j) => {
        const whole = dot(v, j.embedding, 0);
        let best = -1;
        for (let k = 1; k <= parts; k++) best = Math.max(best, dot(v, j.embedding, k * DIMS));
        return 0.5 * whole + 0.5 * best;
      });
      const spread = spreadOf(sims);
      const entries = experienceEntries(cv.cv_text);
      const facts: CvFacts = { degree: cv.facts?.degree ?? null, years: cv.facts?.years ?? null, languages: cv.facts?.languages ?? [] };
      const scored = jobs
        .map((j, i) => ({ job_id: j.id, ...scoreMatch(sims[i], spread, facts, cv.cv_text, j, entries) }))
        .filter((m) => m.score >= KEEP)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_MATCHES);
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
