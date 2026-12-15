/**
 * Saved vacancies, kept with the account (saved_jobs) so they show on every device where the
 * person is signed in. The browser sends changes (src/components/job-tools.tsx) through
 * /api/saved-jobs; everything it sends is checked here.
 */
import { sql } from "@/lib/db";
import { openIds } from "@/lib/jobs";

export const MAX_SAVED_JOBS = 100;
const STAGES = new Set(["saved", "applied", "interview", "offer", "closed"]);

export type SavedJobRow = { id: number; path: string; title: string; org: string | null; savedAt: string; stage?: string; stageAt?: string; closed?: true };

/** Marks the vacancies that have closed or are no longer listed (`closed`), so the header counts only open ones. */
export async function withClosed(rows: SavedJobRow[]): Promise<SavedJobRow[]> {
  const open = await openIds(rows.map((r) => r.id)).catch(() => null);
  if (!open) return rows;
  return rows.map((r) => (open.has(r.id) ? r : { ...r, closed: true as const }));
}

const isoOrNull = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 40) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** One saved vacancy as sent by the browser, or null when anything in it is off. */
export function cleanSavedJob(x: unknown): SavedJobRow | null {
  const j = x as Record<string, unknown> | null;
  if (!j || !Number.isSafeInteger(j.id) || (j.id as number) <= 0) return null;
  if (typeof j.path !== "string" || !/^\/jobs\/[\w-]{1,240}$/.test(j.path)) return null;
  if (typeof j.title !== "string" || !j.title.trim()) return null;
  const org = typeof j.org === "string" && j.org.trim() ? j.org.trim().slice(0, 200) : null;
  const stage = typeof j.stage === "string" && STAGES.has(j.stage) ? j.stage : undefined;
  return {
    id: j.id as number, path: j.path, title: j.title.trim().slice(0, 300), org,
    savedAt: isoOrNull(j.savedAt) ?? new Date().toISOString(),
    stage, stageAt: stage ? isoOrNull(j.stageAt) ?? undefined : undefined,
  };
}

export async function listSavedJobs(subscriberId: number): Promise<SavedJobRow[]> {
  const rows = await sql<{ id: number; path: string; title: string; org: string | null; saved_at: Date; stage: string | null; stage_at: Date | null }[]>`
    select job_id::int as id, path, title, org, saved_at, stage, stage_at from saved_jobs
    where subscriber_id = ${subscriberId} order by saved_at desc, job_id desc limit ${MAX_SAVED_JOBS}`;
  return rows.map((r) => ({
    id: r.id, path: r.path, title: r.title, org: r.org, savedAt: r.saved_at.toISOString(),
    ...(r.stage ? { stage: r.stage } : {}), ...(r.stage_at ? { stageAt: r.stage_at.toISOString() } : {}),
  }));
}

/**
 * Applies the browser's changes: `upsert` (new or changed vacancies) and `remove` (vacancy
 * numbers). Past MAX_SAVED_JOBS, new ones are not added. Returns the list as it now is.
 */
export async function changeSavedJobs(subscriberId: number, upsert: SavedJobRow[], remove: number[]): Promise<SavedJobRow[]> {
  if (remove.length) await sql`delete from saved_jobs where subscriber_id = ${subscriberId} and job_id = any(${remove})`;
  if (upsert.length) {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from saved_jobs where subscriber_id = ${subscriberId}`;
    const have = new Set((await sql<{ id: number }[]>`select job_id::int as id from saved_jobs where subscriber_id = ${subscriberId} and job_id = any(${upsert.map((u) => u.id)})`).map((r) => r.id));
    let room = MAX_SAVED_JOBS - n;
    const rows = upsert.filter((u) => have.has(u.id) || room-- > 0).map((u) => ({
      subscriber_id: subscriberId, job_id: u.id, path: u.path, title: u.title, org: u.org,
      saved_at: new Date(u.savedAt), stage: u.stage ?? null, stage_at: u.stageAt ? new Date(u.stageAt) : null,
    }));
    if (rows.length) {
      await sql`
        insert into saved_jobs ${sql(rows, "subscriber_id", "job_id", "path", "title", "org", "saved_at", "stage", "stage_at")}
        on conflict (subscriber_id, job_id) do update set path = excluded.path, title = excluded.title, org = excluded.org,
          stage = excluded.stage, stage_at = excluded.stage_at`;
    }
  }
  return listSavedJobs(subscriberId);
}
