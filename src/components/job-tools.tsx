"use client";

/**
 * Small tools for job seekers: share a vacancy, and saved vacancies with the application tracker.
 * Saving needs an account, so the list is the same on every device: signed in (the readable
 * sign-in mark, src/lib/account-session.ts), the list lives with the account (/api/saved-jobs);
 * signed out, the bookmark asks the visitor to sign in. Vacancies saved in this browser before
 * saving needed an account (localStorage) move into the account at the first signed-in visit.
 * Loaded on every page (the header's saved count), so it stays small: the /saved list, which
 * renders job rows, is in saved-jobs.tsx.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { forgetAccountAction } from "@/app/account-session-actions";
import { SIGNED_IN_MARK } from "@/lib/account-session";
import { TrackedLink } from "./tracking";

/** Saved in this browser before saving needed an account: read once, moved into the account, then removed. */
const KEY = "pb_saved_jobs";
/** A vacancy the visitor tried to save before signing in: saved into the account once they have. */
const PENDING = "pb_save_after_signin";
const CHANGED = "postbird:saved-changed";
const MAX_SAVED = 100;

/** Where the visitor is with a saved vacancy (the tracker on /saved). Missing means "saved". */
export type Stage = "saved" | "applied" | "interview" | "offer" | "closed";
export const STAGES: { value: Stage; label: string }[] = [
  { value: "saved", label: "Not applied yet" },
  { value: "applied", label: "Applied" },
  { value: "interview", label: "Test or interview" },
  { value: "offer", label: "Offer" },
  { value: "closed", label: "Not selected or withdrew" },
];
/** `closed`: set by the account when the vacancy has closed or is no longer listed (not counted in the header). */
export type SavedJob = { id: number; path: string; title: string; org: string | null; savedAt: string; stage?: Stage; stageAt?: string; closed?: true };

/** The account answered "not signed in" (401) while this browser still had its signed-in mark. */
let signedOut = false;

/**
 * Signed in on this browser (the readable mark beside the account cookie). Never once the account
 * has answered "not signed in" on this page, even if the mark couldn't be removed: otherwise the
 * list would be asked for, and refused, over and over.
 */
export function signedIn(): boolean {
  if (signedOut) return false;
  try {
    return /(?:^|; )pb_in=1(?:;|$)/.test(document.cookie);
  } catch {
    return false;
  }
}

function readLocal(): string {
  try {
    return window.localStorage.getItem(KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function parse(raw: string): SavedJob[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x) => x && Number.isInteger(x.id) && typeof x.path === "string" && typeof x.title === "string") : [];
  } catch {
    return [];
  }
}

/** The account's list once loaded (as JSON, so the snapshot stays the same string until it changes), and whether loading failed. */
let accountRaw: string | null = null;
let loading = false;
let savedError = false;
/** The account's list couldn't be loaded or changed just now. */
export const savedFailed = () => savedError;
/**
 * This browser was signed out without knowing it: it had the signed-in mark, but the account link
 * behind it no longer works ("Sign out on all devices", or the link was replaced). The mark has been
 * cleared; /saved says so and offers to sign in again.
 */
export const savedSignedOut = () => signedOut;
const emit = () => window.dispatchEvent(new Event(CHANGED));

/** The server's answer when the saved list is asked for without a working sign-in. */
class NotSignedIn extends Error {}

/**
 * Clears the signed-in mark after a 401: the header shows "Sign in" again and the saved list stops
 * asking the account (which would only fail again). The account cookie itself, which the browser
 * can't read, is cleared by the server action.
 */
function forgetSignIn() {
  signedOut = true;
  savedError = false;
  accountRaw = null;
  try {
    document.cookie = `${SIGNED_IN_MARK}=; Max-Age=0; path=/`;
    document.documentElement.removeAttribute("data-signed-in");
    document.documentElement.removeAttribute("data-premium");
  } catch { /* no document cookie: nothing to clear */ }
  forgetAccountAction().catch(() => {});
}

async function send(body: { upsert?: SavedJob[]; remove?: number[] }): Promise<SavedJob[] | null> {
  const res = await fetch("/api/saved-jobs", {
    method: body.upsert || body.remove ? "POST" : "GET",
    headers: body.upsert || body.remove ? { "content-type": "application/json" } : undefined,
    body: body.upsert || body.remove ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (res.status === 401) throw new NotSignedIn();
  if (!res.ok) throw new Error(String(res.status));
  return ((await res.json()) as { jobs: SavedJob[] }).jobs;
}

/** Loads the account's list, moving in anything saved in this browser before. Exported for its tests. */
export async function loadAccount() {
  if (loading) return;
  loading = true;
  try {
    let jobs = (await send({}))!;
    let pending = "[]";
    try { pending = window.localStorage.getItem(PENDING) ?? "[]"; } catch { /* storage blocked */ }
    // Only a save asked for within the hour before signing in (the return link lasts as long).
    const wanted = parse(pending).filter((p) => Date.now() - Date.parse(p.savedAt) < 3_600_000);
    const local = [...wanted, ...parse(readLocal())].filter((l, i, all) => !jobs.some((j) => j.id === l.id) && all.findIndex((x) => x.id === l.id) === i);
    if (local.length) jobs = (await send({ upsert: local }))!;
    try { window.localStorage.removeItem(KEY); window.localStorage.removeItem(PENDING); } catch { /* storage blocked: nothing to move next time either */ }
    // The list was full (100): the vacancy they came back for couldn't be added. Say so rather than show it unsaved.
    if (wanted.some((w) => !jobs.some((j) => j.id === w.id))) savedError = true;
    else savedError = false;
    accountRaw = JSON.stringify(jobs);
  } catch (e) {
    // Not signed in after all: no "couldn't load" message that a reload would never fix.
    if (e instanceof NotSignedIn) forgetSignIn();
    else {
      savedError = true;
      accountRaw = accountRaw ?? "[]";
    }
  } finally {
    loading = false;
    emit();
  }
}

/** The list as JSON: the account's when signed in (null while it loads), otherwise this browser's older one. */
function snapshot(): string | null {
  if (!signedIn()) return readLocal();
  if (accountRaw === null) void loadAccount();
  return accountRaw;
}

/**
 * Saves the list. Signed in: the change goes to the account (only what differs is sent), shown at
 * once. Signed out: only this browser's older list can change (vacancies removed from it). False
 * when it couldn't be kept.
 */
export function write(list: SavedJob[]): boolean {
  const next = list.slice(0, MAX_SAVED);
  if (signedIn() && accountRaw !== null) {
    const before = parse(accountRaw);
    const old = new Map(before.map((j) => [j.id, JSON.stringify(j)]));
    const upsert = next.filter((j) => old.get(j.id) !== JSON.stringify(j));
    const remove = before.filter((j) => !next.some((n) => n.id === j.id)).map((j) => j.id);
    accountRaw = JSON.stringify(next);
    emit();
    send({ upsert, remove })
      .then((jobs) => { accountRaw = JSON.stringify(jobs); savedError = false; emit(); })
      .catch((e) => {
        if (e instanceof NotSignedIn) forgetSignIn();
        else { savedError = true; accountRaw = null; }
        emit();
      });
    return true;
  }
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
    emit();
    return true;
  } catch {
    return false;
  }
}

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(CHANGED, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(CHANGED, cb);
  };
}

/** The saved vacancies, or null before they have been read (server render, or the account's list loading). */
export function useSavedJobs(): SavedJob[] | null {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(() => (raw === null ? null : parse(raw)), [raw]);
}

/** Signed in, as the browser sees it (false during the server render). */
export function useSignedIn(): boolean {
  return useSyncExternalStore(subscribe, signedIn, () => false);
}

/** `large`: the card's save button (22px, easy to spot and tap); otherwise text-sized (16px). */
const Bookmark = ({ filled, large = false }: { filled: boolean; large?: boolean }) => (
  <svg viewBox="0 0 16 16" className={`${large ? "h-[22px] w-[22px]" : "h-4 w-4"} shrink-0`} aria-hidden="true">
    <path d="M4 2.5h8v11l-4-2.8-4 2.8z" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

/**
 * The header's link to /saved with how many vacancies are saved (in the account, or in this
 * browser from before). Nothing at all while none are saved or before the list has been read.
 */
/**
 * The header's link to saved jobs. Signed in, it is always there (an empty bookmark until something is
 * saved), with room kept for the count, so saving the first vacancy doesn't shift the menu sideways.
 * Signed out it shows only for vacancies still kept in this browser from before saving needed an account.
 */
export function SavedCount({ className = "px-2", label = false }: { className?: string; label?: boolean }) {
  // Only vacancies still open: a closed one stays on /saved until removed, but isn't counted here.
  const list = useSavedJobs();
  const n = list?.filter((j) => !j.closed).length ?? 0;
  return (
    <Link
      href="/saved"
      data-signed-in-only={n ? undefined : ""}
      aria-label={n ? `Saved jobs: ${n}` : "Saved jobs"}
      title="Saved jobs"
      className={`inline-flex items-center gap-1 rounded-lg py-2 text-sm font-semibold text-accent hover:bg-tint ${className}`}
    >
      <Bookmark filled={n > 0} />
      {label ? <span className="max-xl:hidden">Saved</span> : null}
      <span className="inline-block min-w-[2ch] tabular-nums">{n || ""}</span>
    </Link>
  );
}

/** The sign-in page, set to bring the visitor back to this page afterwards. */
export function signInHref(): string {
  try {
    return `/account/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
  } catch {
    return "/account/login";
  }
}

/** Keeps the vacancy to save once they've signed in (only the latest one; nothing is shown as saved before). */
function rememberPending(job: Omit<SavedJob, "savedAt">) {
  try {
    window.localStorage.setItem(PENDING, JSON.stringify([{ ...job, savedAt: new Date().toISOString() }]));
  } catch { /* storage blocked: they save it again after signing in */ }
}

/** Where "Sign up" in the save prompt goes: the free sign-up, which says there (PendingSaveNote) that an account lets them save the vacancy. */
export const SAVE_SIGNUP_HREF = "/alerts";

/** The vacancy waiting to be saved after signing in or up (rememberPending), while it still counts (an hour). */
export function pendingSave(): SavedJob | null {
  try {
    return parse(window.localStorage.getItem(PENDING) ?? "[]").find((p) => Date.now() - Date.parse(p.savedAt) < 3_600_000) ?? null;
  } catch {
    return null;
  }
}

/**
 * On the sign-up page, for a visitor sent there by the save prompt's "Sign up": says that a free
 * account lets them save the vacancy they chose, and how (sign up, confirm, sign in). Nothing for
 * anyone else, or once they are signed in.
 */
export function PendingSaveNote({ className = "" }: { className?: string }) {
  const title = useSyncExternalStore(subscribe, () => (signedIn() ? null : pendingSave()?.title ?? null), () => null);
  if (!title) return null;
  return (
    <p role="status" className={`rounded-xl border border-sky-rule bg-sky-wash px-4 py-3 text-[0.95rem] text-ink ${className}`}>
      A free account lets you save <strong>{title}</strong>. Sign up for the{" "}
      <a href="#alert-signup" className="font-medium text-accent underline underline-offset-2">free weekly email below</a> and confirm your address; then{" "}
      <Link href="/account/login" className="font-medium text-accent underline underline-offset-2">sign in</Link> within the hour and it will be in your saved jobs.
    </p>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Shown when a signed-out visitor taps Save: saving needs an account, so the list is on every device.
 * A dialog: focus moves into it when it opens (its heading, so a screen reader reads the prompt
 * first), Tab stays inside it, Escape or "Not now" closes it, and focus then returns to the Save
 * button that opened it (`returnTo`).
 */
function SignInToSave({ job, onClose, returnTo }: { job: Omit<SavedJob, "savedAt">; onClose: () => void; returnTo: React.RefObject<HTMLButtonElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const opener = returnTo.current;
    heading.current?.focus();
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        return onClose();
      }
      if (e.key !== "Tab" || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      // Tab from the last control goes to the first, Shift+Tab from the first (or the heading) to the last; focus outside comes back in.
      if (e.shiftKey ? at === first || at === heading.current || !box.current.contains(at) : at === last || !box.current.contains(at)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("keydown", keys);
      // Closed (Escape, "Not now"): back to the Save button, unless a link took the visitor to another page.
      if (opener?.isConnected) opener.focus();
    };
  }, [onClose, returnTo]);
  return createPortal(
    <div ref={box} role="dialog" aria-modal="true" aria-labelledby="save-signin-h" aria-describedby="save-signin-d" className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-2xl border border-rule bg-paper p-5 shadow-[0_12px_40px_rgb(10_37_102/0.22)]">
      <p ref={heading} tabIndex={-1} id="save-signin-h" className="font-display text-lg font-bold text-ink outline-none">Sign in to save jobs</p>
      <p id="save-signin-d" className="mt-1 text-[0.95rem] text-ink">Saved vacancies and your application progress are kept in your account, so you see them on every device. An account is free.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link href={signInHref()} onClick={() => rememberPending(job)} className="inline-flex min-h-11 items-center rounded-lg bg-brand px-4 font-semibold text-white no-underline hover:bg-accent">Sign in</Link>
        <Link href={SAVE_SIGNUP_HREF} onClick={() => rememberPending(job)} className="inline-flex min-h-11 items-center rounded-lg border border-rule px-4 font-semibold text-ink no-underline hover:border-accent">Sign up</Link>
        <button type="button" onClick={onClose} className="ml-auto inline-flex min-h-11 items-center px-2 text-sm text-slate underline underline-offset-2">Not now</button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Save / Saved toggle. `compact`: icon only (job rows), with the job title in its accessible name.
 * Sits above the row's full-size link (relative z-10) so it can be clicked on its own. Signed out,
 * it asks the visitor to sign in instead (it can still remove a vacancy saved here before).
 */
export function SaveButton({ job, compact = false }: { job: Omit<SavedJob, "savedAt">; compact?: boolean }) {
  const list = useSavedJobs();
  const [blocked, setBlocked] = useState(false);
  const [ask, setAsk] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setAsk(false), []);
  const saved = Boolean(list?.some((j) => j.id === job.id));
  const toggle = () => {
    if (!saved && !signedIn()) return setAsk(true);
    if (list === null) return;
    const next = saved ? list.filter((j) => j.id !== job.id) : [{ ...job, savedAt: new Date().toISOString() }, ...list.filter((j) => j.id !== job.id)];
    setBlocked(!write(next));
  };
  const prompt = ask ? <SignInToSave job={job} onClose={close} returnTo={button} /> : null;
  if (compact) {
    return (
      <>
        <button
          ref={button}
          type="button"
          onClick={toggle}
          aria-pressed={saved}
          aria-label={saved ? `Remove ${job.title} from saved jobs` : `Save ${job.title}`}
          title={blocked ? "This browser doesn't allow saving" : saved ? "Saved" : "Save"}
          // A 44×44px tap area, without a border: one quiet icon per card.
          className={`relative z-10 flex h-11 w-11 items-center justify-center rounded-[10px] bg-transparent transition-[color,background-color,border-color,transform] duration-150 hover:bg-tint active:scale-90 ${saved ? "text-accent motion-safe:animate-[save-pop_220ms_ease-out]" : "text-tint-ink hover:text-accent"}`}
        >
          <Bookmark filled={saved} large />
        </button>
        {prompt}
      </>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-pressed={saved}
        className="btn btn-quiet px-3 text-accent hover:bg-tint"
      >
        <Bookmark filled={saved} />
        {saved ? "Saved" : "Save"}
      </button>
      {blocked ? <span role="status" className="text-xs text-slate">This browser doesn&apos;t allow saving.</span> : null}
      {prompt}
    </span>
  );
}

/**
 * Under Save on a vacancy's page, once the vacancy is saved: "Premium reminds you 3 days before it
 * closes", linking to the trial page for that vacancy. For non-members only: a member's browser
 * hides it (data-premium-promo), since members get the reminder already. The page renders it only
 * for a vacancy with a closing date ahead.
 */
export function SaveReminderHint({ jobId }: { jobId: number }) {
  const list = useSavedJobs();
  if (!list?.some((j) => j.id === jobId)) return null;
  return (
    <p data-premium-promo="" className="mt-2 text-sm text-slate">
      <TrackedLink href={`/pricing/trial?remind=${jobId}`} event="premium_cta_click" source="job-save-reminder" className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-2 sm:min-h-0">
        Premium reminds you 3 days before it closes
      </TrackedLink>
    </p>
  );
}

/** Share: the phone's share sheet where there is one, otherwise copy the link. */
export function ShareButton({ url, title }: { url: string; title: string }) {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 2500);
    return () => clearTimeout(t);
  }, [note]);
  const share = async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return; // closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNote("Link copied");
    } catch {
      setNote(url);
    }
  };
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <button type="button" onClick={share} className="btn btn-quiet px-3 text-accent hover:bg-tint">
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" aria-hidden="true"><path d="M8 10V2.5M5 5.5l3-3 3 3M3.5 8.5v5h9v-5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
        Share
      </button>
      {note ? <span role="status" className="min-w-0 break-all text-xs text-slate">{note}</span> : null}
    </span>
  );
}
