import Link from "next/link";
import { Suspense, type ComponentProps } from "react";
import { logoutAction, syncNowAction } from "./actions";
import { feedbackUnread } from "./feedback-seen";

export { inputCls } from "./styles";
export { triggerWords, weekWords } from "./words";

/**
 * Every link in the admin. Never prefetched: each prefetch is a billed request to the host, and a prefetch of
 * Admin → Feedback would mark its messages as read. The admin's pages use this, not next/link (tests/admin-rules.test.ts).
 */
export function A(props: ComponentProps<typeof Link>) {
  return <Link {...props} prefetch={false} />;
}

/** On a phone, anything to tap is at least 44px high (links are given the height, and their text centred in it). */
export const tap = "max-sm:inline-flex max-sm:min-h-11 max-sm:items-center";

const TABS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/feeds", label: "Feeds" },
  { href: "/admin/imports", label: "Import history" },
  { href: "/admin/jobs", label: "Listings" },
  { href: "/admin/organizations", label: "Organizations" },
  { href: "/admin/feedback", label: "Feedback" },
  { href: "/admin/subscribers", label: "Subscribers" },
];

/** How many messages arrived since Admin → Feedback was last opened; nothing when none (or when it can't be counted). */
async function UnreadFeedback() {
  const n = await feedbackUnread().catch(() => 0);
  if (!n) return null;
  return (
    <span className="ml-1.5 inline-block min-w-5 rounded-full bg-[#9b1c1c] px-1.5 text-center text-xs font-semibold leading-5 text-white">
      {n > 99 ? "99+" : n}<span className="sr-only"> unread</span>
    </span>
  );
}

export function AdminShell({ title, active, children, actions }: { title: string; active: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[78rem] px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Admin" className="flex flex-wrap gap-1">
          {TABS.map((t) => (
            <A
              key={t.href}
              href={t.href}
              aria-current={active === t.href ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 text-sm ${tap} ${active === t.href ? "bg-brand text-white" : "text-slate hover:bg-paper hover:text-ink"}`}
            >
              {t.label}
              {t.href === "/admin/feedback" && active !== t.href ? <Suspense fallback={null}><UnreadFeedback /></Suspense> : null}
            </A>
          ))}
        </nav>
        <div className="flex items-center gap-4">
          {/* The admin has no public header or footer (src/app/admin/layout.tsx): this is the way back to the site. */}
          <A href="/" className={`text-sm text-slate hover:text-ink ${tap}`}>View site</A>
          <form action={logoutAction}>
            <button className={`text-sm text-slate hover:text-ink ${tap}`}>Sign out</button>
          </form>
        </div>
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[1.9rem] font-semibold text-ink">{title}</h1>
        {actions}
      </div>
      <div className="mt-6">{children}</div>
    </div>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-rule bg-paper p-5 ${className}`}>{children}</div>;
}

/** `className`: e.g. "max-sm:col-span-2" for a figure too long for half a phone's width (money). */
export function Stat({ label, value, hint, className = "" }: { label: string; value: React.ReactNode; hint?: React.ReactNode; className?: string }) {
  return (
    <Card className={`min-w-0 max-sm:p-4 ${className}`}>
      <div className="text-sm text-slate">{label}</div>
      <div className="mt-1 font-display text-[1.7rem] font-semibold leading-tight tabular-nums text-ink [overflow-wrap:anywhere] sm:text-3xl">{value}</div>
      {hint ? <div className="mt-1 text-xs text-slate">{hint}</div> : null}
    </Card>
  );
}

/** The words shown for a stored status where the stored word is a developer's ("success", "created"). */
const STATUS_WORDS: Record<string, string> = { success: "done", created: "new", feed_error: "feed error", ok: "ok" };

/**
 * Green: went well. Red: failed, and only that. Amber: worth a look but not a failure (partly done, a duplicate,
 * waiting). Grey: nothing to do. `label`: other words for the same status (e.g. "awaiting confirmation").
 */
export function StatusPill({ status, label }: { status: string; label?: string }) {
  const good = "bg-remote-bg text-remote", amber = "bg-[#fdf1d3] text-[#7a4a00]", grey = "bg-mist text-slate", bad = "bg-[#fde8e8] text-[#9b1c1c]";
  const tone: Record<string, string> = {
    success: good, ok: good, active: good, confirmed: good, created: good, done: good,
    partial: amber, duplicate: amber, pending: amber, quiet: amber,
    expired: grey, archived: grey, skipped: grey, running: grey, unsubscribed: grey, updated: "bg-mist text-ink",
    failed: bad, error: bad, feed_error: bad, removed: bad,
  };
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${tone[status] ?? grey}`}>{label ?? STATUS_WORDS[status] ?? status.replace("_", " ")}</span>;
}

/**
 * `stack`: under 640px each row becomes a card with its cells one under another (their column names from each
 * cell's data-label), so a button in the last column is never off-screen. The rules are in src/app/admin/layout.tsx.
 */
export function Table({ head, children, stack = false }: { head: string[]; children: React.ReactNode; stack?: boolean }) {
  return (
    <div className={`min-w-0 overflow-x-auto rounded-xl border border-rule bg-paper ${stack ? "admin-stack" : ""}`}>
      <table className="w-full text-left text-sm">
        <thead className="border-b border-rule bg-mist text-slate">
          <tr>{head.map((h, i) => <th key={`${h}${i}`} className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-rule">{children}</tbody>
      </table>
    </div>
  );
}

/**
 * A count in a table, shaded for reading at a glance: zero is faint, and the larger a number is within its
 * column (`max`), the deeper its tint. "goal" columns (apply clicks, sign-ups, trials, payments, book and
 * partner clicks) are green and bold whenever they aren't zero; the others are blue.
 */
export function NumCell({ n, max, goal = false }: { n: number; max: number; goal?: boolean }) {
  if (!n) return <td className="px-4 py-2 tabular-nums text-[#8593a5]">0</td>;
  const share = max > 0 ? Math.min(1, n / max) : 0;
  const bg = goal ? `rgba(31,138,76,${(0.1 + 0.22 * share).toFixed(3)})` : `rgba(36,89,201,${(0.04 + 0.2 * share).toFixed(3)})`;
  return <td className={`px-4 py-2 tabular-nums ${goal ? "font-semibold text-[#145c34]" : "text-ink"}`} style={{ backgroundColor: bg }}>{n}</td>;
}

/** The largest value of each column, for NumCell. */
export function columnMax<T>(rows: T[], pick: (r: T) => number[]): number[] {
  return rows.reduce<number[]>((m, r) => pick(r).map((v, i) => Math.max(m[i] ?? 0, v)), []);
}

/**
 * A section that is folded away on phones (tap its heading to open it) and always open from 640px
 * (the rules are in src/app/admin/layout.tsx). `open`: open on phones too.
 */
export function Fold({ title, hint, children, open = false, className = "mt-3 sm:mt-8" }: { title: string; hint?: React.ReactNode; children: React.ReactNode; open?: boolean; className?: string }) {
  return (
    <details className={`admin-fold min-w-0 ${className}`} open={open}>
      <summary className="rounded-lg text-xl font-semibold text-ink max-sm:border max-sm:border-rule max-sm:bg-paper max-sm:px-4 max-sm:py-3 max-sm:text-base">{title}</summary>
      {hint ? <p className="mt-1 text-sm text-slate">{hint}</p> : null}
      <div className="mt-4">{children}</div>
    </details>
  );
}

/**
 * The tick box that goes with a button that can't be undone or sends email (the same pattern as "Cancel plan"):
 * the browser won't submit the form until it is ticked, and the action checks `confirm` again.
 */
export function ConfirmTick({ children, disabled = false, className = "" }: { children: React.ReactNode; disabled?: boolean; className?: string }) {
  return (
    // On a phone the whole label is the tap area (44px high) and the box itself is larger.
    <label className={`flex items-center gap-2 text-sm text-ink max-sm:min-h-11 ${className}`}>
      <input type="checkbox" name="confirm" required disabled={disabled} className="h-4 w-4 shrink-0 max-sm:h-6 max-sm:w-6" /> {children}
    </label>
  );
}

/** A small button that stands beside a tick box or ends a row: "Remove", "Cancel plan". 44px high on a phone. */
export const smallBtn = "rounded-lg border border-rule bg-paper px-3 py-1.5 font-medium text-ink max-sm:min-h-11 max-sm:px-4";

/** "Import now" with its tick box (Overview, Feeds, Import history). */
export function SyncNowForm() {
  return (
    <form action={syncNowAction} className="flex flex-wrap items-center gap-2">
      <ConfirmTick>Yes, start an import</ConfirmTick>
      <button className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-accent max-sm:min-h-11">Import now</button>
    </form>
  );
}

export function fmtDateTime(d: Date | string | null): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  // The admin's time zone (as the overview's days), e.g. "13 Dec, 10:39"; the year only when it isn't this year.
  const tz = "Asia/Ho_Chi_Minh";
  const thisYear = new Date().toLocaleDateString("en-GB", { timeZone: tz, year: "numeric" });
  const year = date.toLocaleDateString("en-GB", { timeZone: tz, year: "numeric" });
  return date.toLocaleString("en-GB", {
    timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    ...(year === thisYear ? {} : { year: "numeric" }),
  });
}

export function olderThanHours(d: Date | string, hours: number): boolean {
  return Date.now() - new Date(d).getTime() > hours * 3600_000;
}
