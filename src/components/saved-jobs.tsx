"use client";

/**
 * The /saved page's list: the saved vacancies (see job-tools.tsx) that are still open. In a module
 * of its own, so the job rows it renders (job-card.tsx, with the country list) are only loaded on /saved.
 */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { JobListItem } from "@/lib/jobs";
import { JobCard } from "./job-card";
import { savedFailed, savedSignedOut, STAGES, useSavedJobs, useSignedIn, write, type SavedJob, type Stage } from "./job-tools";

/** "Where are you with this one?": a select under each saved vacancy, kept with the saved list in the account. */
function StagePicker({ job, list }: { job: SavedJob; list: SavedJob[] }) {
  const id = `stage-${job.id}`;
  const set = (stage: Stage) =>
    write(list.map((j) => (j.id === job.id ? { ...j, stage, stageAt: new Date().toISOString() } : j)));
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pt-2 text-sm">
      <label htmlFor={id} className="text-slate">Your progress</label>
      <select
        id={id}
        value={job.stage ?? "saved"}
        onChange={(e) => set(e.target.value as Stage)}
        className="min-h-10 rounded-lg border border-rule bg-paper px-2.5 py-1.5 text-ink"
      >
        {STAGES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
      {job.stageAt && job.stage && job.stage !== "saved" ? (
        <span className="text-slate">since {new Date(job.stageAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
      ) : null}
    </div>
  );
}

/** The /saved page: saved vacancies that are still open, newest saved first. */
/** Signed out: saving needs an account (and anything saved in this browser before moves into it). */
function SignInNote({ hasLocal }: { hasLocal: boolean }) {
  return (
    <div className="mb-5 rounded-xl border-2 border-accent/40 bg-tint p-5">
      <p className="font-semibold text-ink">{hasLocal ? "These are saved in this browser only" : "Sign in to see your saved vacancies"}</p>
      <p className="mt-1 text-[0.95rem] text-ink">
        {hasLocal
          ? "Sign in, and they move into your account: then you see them, and your progress, on every device."
          : "Saved vacancies and your application progress are kept in your account, so they're the same on every device."}
      </p>
      <p className="mt-3 flex flex-wrap gap-3">
        <Link href="/account/login?next=%2Fsaved" className="inline-flex min-h-11 items-center rounded-lg bg-brand px-4 font-semibold text-white no-underline hover:bg-accent">Sign in</Link>
        <Link href="/alerts" className="inline-flex min-h-11 items-center rounded-lg border border-rule bg-paper px-4 font-semibold text-ink no-underline hover:border-accent">Sign up</Link>
      </p>
    </div>
  );
}

export function SavedJobs() {
  const signedIn = useSignedIn();
  const list = useSavedJobs();
  const ids = useMemo(() => (list ?? []).map((j) => j.id), [list]);
  const key = ids.join(",");
  const [result, setResult] = useState<{ key: string; jobs: JobListItem[] } | { key: string; error: true } | null>(null);
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    fetch(`/api/saved?ids=${key}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { jobs: JobListItem[] }) => !cancelled && setResult({ key, jobs: d.jobs }))
      .catch(() => !cancelled && setResult({ key, error: true }));
    return () => {
      cancelled = true;
    };
  }, [key]);

  if (list === null) return <p className="text-slate">Loading your saved jobs…</p>;
  // The account no longer accepted this browser's sign-in (401): reloading wouldn't help, signing in again does.
  if (!signedIn && savedSignedOut() && !list.length) {
    return (
      <div role="alert" className="rounded-xl border-2 border-accent/40 bg-tint p-5">
        <p className="font-semibold text-ink">You&apos;ve been signed out.</p>
        <p className="mt-1 text-[0.95rem] text-ink">Your saved vacancies are safe in your account.</p>
        <p className="mt-3">
          <Link href="/account/login?next=%2Fsaved" className="inline-flex min-h-11 items-center rounded-lg bg-brand px-4 font-semibold text-white no-underline hover:bg-accent">Sign in again</Link>
        </p>
      </div>
    );
  }
  if (!signedIn && !list.length) return <SignInNote hasLocal={false} />;
  if (signedIn && savedFailed() && !list.length) return <p role="alert" className="text-ink">We couldn&apos;t load your saved vacancies just now. Please reload the page.</p>;
  if (!list.length) {
    return (
      <div className="rounded-xl border border-dashed border-rule p-6">
        <p className="text-ink">You haven&apos;t saved any vacancies yet.</p>
        <p className="mt-1 text-slate">Use the bookmark beside a vacancy, or Save on its page, to keep it here.</p>
        <p className="mt-4"><Link href="/jobs" className="font-medium text-accent underline">Browse open vacancies</Link></p>
      </div>
    );
  }
  if (!result || result.key !== key) return <p className="text-slate">Checking which saved vacancies are still open…</p>;
  if ("error" in result) return <p role="alert" className="text-ink">We couldn&apos;t check your saved vacancies just now. Please reload the page.</p>;
  const order = new Map(ids.map((id, i) => [id, i]));
  const open = [...result.jobs].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const byId = new Map(list.map((j) => [j.id, j]));
  const closed = list.filter((j) => !open.some((o) => o.id === j.id));
  // Closed vacancies you applied to stay, with their progress; the others can be cleared.
  const tracked = closed.filter((j) => j.stage && j.stage !== "saved");
  const untracked = closed.filter((j) => !j.stage || j.stage === "saved");
  const counts = STAGES.filter((s) => s.value !== "saved").map((s) => ({ ...s, n: list.filter((j) => j.stage === s.value).length })).filter((s) => s.n);
  return (
    <div>
      {!signedIn ? <SignInNote hasLocal /> : null}
      {/* Premium's deadline reminder (runSavedReminders in src/lib/digest.ts), by the browser's Premium mark. */}
      {signedIn ? (
        <p className="mb-4 rounded-lg bg-mist px-4 py-3 text-sm text-ink">
          <span data-premium-only="">We email you 3 days before a vacancy here closes, unless you&apos;ve marked it applied.</span>
          <span data-premium-promo="">With <Link href="/pricing" className="font-semibold text-accent underline underline-offset-2">Premium</Link>, we email you 3 days before a vacancy here closes.</span>
        </p>
      ) : null}
      {counts.length ? (
        <p className="mb-4 text-[0.95rem] text-ink">
          {counts.map((c, i) => <span key={c.value}>{i ? " · " : ""}{c.label}: <strong>{c.n}</strong></span>)}
        </p>
      ) : (
        <p className="mb-4 text-sm text-slate">Track your applications: set &ldquo;Your progress&rdquo; under each vacancy.</p>
      )}
      {open.length ? (
        <ul className="grid gap-4">
          {open.map((j) => (
            <li key={j.id}>
              <JobCard job={j} />
              {byId.get(j.id) ? <StagePicker job={byId.get(j.id)!} list={list} /> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-ink">None of your saved vacancies is open any more.</p>}
      {tracked.length ? (
        <section className="mt-8" aria-labelledby="tracked-closed-h">
          <h2 id="tracked-closed-h" className="text-lg font-semibold text-ink">Closed vacancies you applied to</h2>
          <ul className="mt-3 grid gap-3">
            {tracked.map((j) => (
              <li key={j.id} className="rounded-xl border border-rule p-4">
                <p className="font-semibold text-ink">{j.title}</p>
                {j.org ? <p className="text-sm text-slate">{j.org}</p> : null}
                <StagePicker job={j} list={list} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {untracked.length ? (
        <div className="mt-6 text-sm text-slate">
          <p>
            {untracked.length === 1 ? "1 saved vacancy has closed or is no longer listed." : `${untracked.length} saved vacancies have closed or are no longer listed.`}{" "}
            <button type="button" onClick={() => write(list.filter((j) => !untracked.some((u) => u.id === j.id)))} className="font-medium text-accent underline">
              Remove {untracked.length === 1 ? "it" : "them"} from this list
            </button>
          </p>
        </div>
      ) : null}
    </div>
  );
}
