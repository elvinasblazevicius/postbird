import { openDayToday } from "@/lib/open-day";
import { cache } from "react";
import { getJob, type JobDetail } from "@/lib/jobs";
import { newerIndexableCopy } from "@/lib/job-page";
import { parseJobParam } from "@/lib/site";

/** The job behind a /jobs/<slug> URL (shared by the page and its metadata within one request). */
export const loadJob = cache(async (param: string) => {
  const id = parseJobParam(param);
  if (!id) return null;
  const job = await getJob(id);
  // Listings removed by an admin are treated as never having existed.
  if (!job || job.status === "removed") return null;
  return job;
});

/** Open: still listed by its source and not past its published closing date. */
export function isJobOpen(job: JobDetail) {
  return job.status === "active" && (!job.deadline || job.deadline >= openDayToday());
}

/**
 * For an older copy of a vacancy posted twice (lists show only the newest, see isListed in
 * src/lib/jobs.ts): the newer copy search engines should index instead, when that copy's own page is
 * indexable. Null otherwise: this page is then the one to index. Shared by the page and its metadata.
 */
export const loadNewerCopy = cache(async (id: number) => newerIndexableCopy(id).catch(() => null));

/**
 * Whether search engines may index an open vacancy's page: never demo data, never a vacancy still
 * held back from the lists (its details are being looked for, so it isn't shown anywhere yet), and
 * only with a text of its own unless the site indexes pages without one.
 */
export function isJobIndexable(job: JobDetail, indexWithoutDescription: boolean) {
  return !job.is_demo && !job.held && (Boolean(job.description_html || job.summary) || indexWithoutDescription);
}
