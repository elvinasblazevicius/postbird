/**
 * A backup timer for the scheduled jobs (.github/workflows/scheduled.yml). GitHub starts scheduled
 * runs hours late or drops them at busy times (on 21 Dec 2026 nothing ran between 02:42 and 08:15
 * UTC, so the daily emails were late); Netlify's scheduled functions run on time. Every hour at
 * minute 40 this asks GitHub to start the workflow by hand (workflow_dispatch), like the admin page's
 * "Import now": the import on even hours, unless a run started in the last 50 minutes (GitHub's own
 * timer at :17 and :47 usually did), and the emails at 06:40, 09:40 and 12:40 UTC, after GitHub's
 * own email runs at :23. The emails go to each subscriber once a day however many runs there are
 * (src/lib/digest.ts), and email runs queue apart from imports (the workflow's concurrency groups),
 * so a late import never cancels a waiting email run.
 *
 * Needs GITHUB_DISPATCH_TOKEN (fine-grained, this repository, "Actions: Read and write") and
 * GITHUB_REPOSITORY ("owner/repo") on Netlify; without them it does nothing.
 */
const EMAIL_HOURS_UTC = [6, 9, 12];

export function taskForHour(hour: number): "digest" | "sync" | null {
  if (EMAIL_HOURS_UTC.includes(hour)) return "digest";
  return hour % 2 === 0 ? "sync" : null;
}

/** Whether a run of the workflow (any kind) was created in the last `minutes`; null when GitHub can't be asked. */
async function ranRecently(repo: string, headers: Record<string, string>, minutes: number): Promise<boolean | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/scheduled.yml/runs?per_page=5`, { headers, signal: AbortSignal.timeout(6_000) });
    if (!res.ok) return null;
    const runs = ((await res.json()) as { workflow_runs?: { created_at?: string }[] }).workflow_runs ?? [];
    return runs.some((r) => r.created_at && Date.now() - Date.parse(r.created_at) < minutes * 60_000);
  } catch {
    return null;
  }
}

export default async function kickScheduledJobs(): Promise<Response> {
  const task = taskForHour(new Date().getUTCHours());
  const token = process.env.GITHUB_DISPATCH_TOKEN?.trim();
  const repo = process.env.GITHUB_REPOSITORY?.trim();
  if (!task || !token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return new Response(null, { status: 204 });
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  // An import only when none ran lately (each one reads every feed and tidies the whole table); when
  // GitHub can't be asked, it is started anyway (a run that finds nothing new is quick).
  if (task === "sync" && (await ranRecently(repo, headers, 50))) return new Response(null, { status: 204 });
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/scheduled.yml/dispatches`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main", inputs: { task } }),
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status !== 204) console.error(`kick-scheduled-jobs: GitHub answered ${res.status} for ${task}`);
  } catch (e) {
    console.error(`kick-scheduled-jobs: ${task} not started: ${(e as Error).message}`);
  }
  return new Response(null, { status: 204 });
}

export const config = { schedule: "40 * * * *" };
