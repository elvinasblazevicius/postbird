/**
 * A backup timer for the scheduled jobs (.github/workflows/scheduled.yml). GitHub starts scheduled
 * runs hours late or drops them at busy times (on 21 Dec 2026 nothing ran between 02:42 and 08:15
 * UTC, so the daily emails were late); Netlify's scheduled functions run on time. Every hour at
 * minute 5 this asks GitHub to start the workflow by hand (workflow_dispatch), like the admin page's
 * "Import now": the import on even hours, and the emails at 06:05, 09:05 and 12:05 UTC (the
 * emails run imports the CV matches first). A run GitHub's own timer also starts waits for the
 * other (concurrency in the workflow), and the emails go to each subscriber once a day however
 * many runs there are (src/lib/digest.ts), so a duplicate costs a few minutes of a free runner.
 *
 * Needs GITHUB_DISPATCH_TOKEN (fine-grained, this repository, "Actions: Read and write") and
 * GITHUB_REPOSITORY ("owner/repo") on Netlify; without them it does nothing.
 */
const EMAIL_HOURS_UTC = [6, 9, 12];

export function taskForHour(hour: number): "digest" | "sync" | null {
  if (EMAIL_HOURS_UTC.includes(hour)) return "digest";
  return hour % 2 === 0 ? "sync" : null;
}

export default async function kickScheduledJobs(): Promise<Response> {
  const task = taskForHour(new Date().getUTCHours());
  const token = process.env.GITHUB_DISPATCH_TOKEN?.trim();
  const repo = process.env.GITHUB_REPOSITORY?.trim();
  if (!task || !token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return new Response(null, { status: 204 });
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/scheduled.yml/dispatches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main", inputs: { task } }),
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status !== 204) console.error(`kick-scheduled-jobs: GitHub answered ${res.status} for ${task}`);
  } catch (e) {
    console.error(`kick-scheduled-jobs: ${task} not started: ${(e as Error).message}`);
  }
  return new Response(null, { status: 204 });
}

export const config = { schedule: "5 * * * *" };
