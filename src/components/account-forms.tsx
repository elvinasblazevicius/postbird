"use client";

/** Forms on the account page (/account) and "Email me my account link" (/account/login). */
import { useActionState, useEffect, useState } from "react";
import type { FormState } from "@/app/actions";
import { cancelPlanAction } from "@/app/cancel-actions";
import { deleteAccountAction } from "@/app/delete-account-actions";
import { ALERT_NAME_MAX } from "@/lib/alert-name";
import { CANCEL_REASONS } from "@/lib/cancel-reasons";
import {
  accountLinkAction, accountUnsubscribeAction, saveSearchFromJobsAction, frequencyAction, portalAction, removeSearchAction, renameSearchAction, restartPlanAction, resubscribeAction,
} from "@/app/billing-actions";

const initial: FormState = { status: "idle", message: "" };

const field = "field";
const primary = "btn btn-primary";
const secondary = "rounded-lg border border-rule bg-paper min-h-11 px-4 py-2 text-sm font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60";

function Message({ state }: { state: FormState }) {
  if (state.status === "idle") return null;
  return (
    <p role={state.status === "error" ? "alert" : "status"} className={`mt-2 text-sm ${state.status === "error" ? "text-[#9b1c1c]" : "text-remote"}`}>
      {state.message}
    </p>
  );
}

/** `name`: the alert's description, so screen readers hear which one ("Remove alert: …"). */
export function RemoveSearchButton({ t, id, name }: { t: string; id: number; name?: string }) {
  const [state, action, pending] = useActionState(removeSearchAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <input type="hidden" name="id" value={String(id)} />
      <button disabled={pending} aria-label={name ? `Remove alert: ${name}` : undefined} className={secondary}>{pending ? "Removing…" : "Remove"}</button>
      {state.status === "error" ? <Message state={state} /> : null}
    </form>
  );
}

/**
 * "Rename" an alert on the account page: a folded field for the member's own name for it (empty = back
 * to its description). `name`: its current name; `title`: what it is called now, for screen readers.
 */
export function RenameSearchForm({ t, id, name, title }: { t: string; id: number; name: string | null; title: string }) {
  const [state, action, pending] = useActionState(renameSearchAction, initial);
  const fieldId = `alert-name-${id}`;
  return (
    <details className="mt-1">
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center text-sm font-medium text-accent underline underline-offset-2 [&::-webkit-details-marker]:hidden">
        {name ? "Rename" : "Name this alert"}<span className="sr-only">: {title}</span>
      </summary>
      <form action={action} className="mt-1 flex flex-wrap items-end gap-2">
        <input type="hidden" name="t" value={t} />
        <input type="hidden" name="id" value={String(id)} />
        <div className="min-w-0 flex-1 basis-56">
          <label htmlFor={fieldId} className="mb-1 block text-sm font-medium text-ink">Alert name</label>
          <input id={fieldId} name="name" type="text" defaultValue={name ?? ""} maxLength={ALERT_NAME_MAX} placeholder="e.g. Data jobs in East Africa" autoComplete="off" aria-describedby={`${fieldId}-hint`} className={field} />
        </div>
        <button disabled={pending} className={secondary}>{pending ? "Saving…" : "Save name"}</button>
      </form>
      <p id={`${fieldId}-hint`} className="mt-1 text-xs text-slate">Up to {ALERT_NAME_MAX} characters. Leave it empty to show the search instead.</p>
      <Message state={state} />
    </details>
  );
}

/**
 * "Add this search to my alerts": the jobs page's alert panel, in a signed-in browser (see
 * saveSearchFromJobsAction). `search`: the page's search, as in its address.
 */
export function SaveSearchButton({ search }: { search: string }) {
  const [state, action, pending] = useActionState(saveSearchFromJobsAction, initial);
  return (
    <form action={action} className="mt-3">
      <input type="hidden" name="search" value={search} />
      <button disabled={pending || state.status === "success"} className={primary}>
        {pending ? "Adding…" : state.status === "success" ? "Added" : "Add this search to my alerts"}
      </button>
      <Message state={state} />
      {state.status === "success" ? (
        <p className="mt-1 text-sm"><a href="/account" className="text-accent underline underline-offset-2">See your alerts</a></p>
      ) : null}
    </form>
  );
}

/** The alert being edited (from "Edit" on the account page), kept for this tab while its search changes. */
const EDIT_KEY = "pb_edit_alert";
type Editing = { id: string; name: string };

function readEditing(): Editing | null {
  try {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("edit");
    if (id && /^\d{1,12}$/.test(id)) {
      const e = { id, name: (q.get("editname") ?? "").slice(0, 200) };
      window.sessionStorage.setItem(EDIT_KEY, JSON.stringify(e));
      return e;
    }
    const v = JSON.parse(window.sessionStorage.getItem(EDIT_KEY) ?? "null") as Editing | null;
    return v && /^\d{1,12}$/.test(v.id) ? v : null;
  } catch {
    return null;
  }
}

function stopEditing() {
  try { window.sessionStorage.removeItem(EDIT_KEY); } catch { /* storage blocked: nothing kept */ }
}

/**
 * "Edit" an alert: the account page opens the jobs page with that alert's search (?edit=<id>). This bar
 * stays above the results (also when nothing matches) while the search is changed, for this tab only,
 * and saves the search on the page over that alert. Shown only when signed in on this browser.
 * `description`: the page's search in words (describeSearch), shown under the alert's name.
 */
export function EditAlertBar({ search, description }: { search: string; description?: string | null }) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [state, action, pending] = useActionState(saveSearchFromJobsAction, initial);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address or this tab's storage after the page loads
  useEffect(() => setEditing(readEditing()), []);
  // Done once it is saved, or the alert no longer exists; after any other error the visitor can try again.
  useEffect(() => {
    if (state.status === "success" || (state.status === "error" && state.message === "gone")) stopEditing();
  }, [state.status, state.message]);
  if (!editing) return null;
  const gone = state.status === "error" && state.message === "gone";
  return (
    <div data-signed-in-only="" role="region" aria-label="Editing an alert" className="mb-5 rounded-xl border border-accent/40 bg-tint p-4">
      {state.status === "success" ? (
        <p className="text-[0.95rem] text-ink" role="status">
          {state.message} <a href="/account#alerts" className="font-medium text-accent underline underline-offset-2">See your alerts</a>
        </p>
      ) : gone ? (
        <p className="text-[0.95rem] text-ink" role="status">That alert was already removed. To keep this search, add it as a new alert with the alerts button on this page.</p>
      ) : (
        <form action={action} className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <input type="hidden" name="search" value={search} />
          <input type="hidden" name="replace" value={editing.id} />
          <p className="min-w-0 flex-1 basis-64 text-[0.95rem] text-ink">
            <strong>Editing your alert{editing.name ? <>: {editing.name}</> : null}.</strong> Change the search on this page, then save it.
            {description && description !== editing.name ? <span className="mt-0.5 block text-sm text-slate">Search on this page: {description}</span> : null}
          </p>
          <span className="flex items-center gap-3">
            <button disabled={pending} className={primary}>{pending ? "Saving…" : "Save changes to this alert"}</button>
            <button type="button" onClick={() => { stopEditing(); setEditing(null); }} className="min-h-11 text-sm font-medium text-accent underline underline-offset-2">Stop editing</button>
          </span>
          {state.status === "error" ? <div className="basis-full"><Message state={state} /></div> : null}
        </form>
      )}
    </div>
  );
}

/** `t`: the account link (account page); `token`: the unsubscribe token (the alerts page from an alert email). */
export function FrequencyForm({ t, token, current }: { t?: string; token?: string; current: "daily" | "weekly" }) {
  const [state, action, pending] = useActionState(frequencyAction, initial);
  // Shown at once (the alerts page isn't drawn again after a change).
  const [choice, setChoice] = useState(current);
  return (
    <form action={action}>
      {t ? <input type="hidden" name="t" value={t} /> : <input type="hidden" name="token" value={token ?? ""} />}
      <div className="flex flex-wrap gap-2" role="group" aria-label="How often">
        {(["daily", "weekly"] as const).map((f) => (
          <button
            key={f}
            name="frequency"
            value={f}
            disabled={pending}
            onClick={() => setChoice(f)}
            aria-pressed={choice === f}
            className={`rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-60 ${choice === f ? "border-brand bg-brand text-white" : "border-rule bg-paper text-ink hover:border-accent hover:text-accent"}`}
          >
            {f === "daily" ? "Daily" : "Weekly"}
          </button>
        ))}
      </div>
      <Message state={state} />
    </form>
  );
}

export function PortalButton({ t }: { t: string }) {
  const [state, action, pending] = useActionState(portalAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <button disabled={pending} className={secondary}>{pending ? "Opening billing…" : "Manage billing"}</button>
      <Message state={state} />
    </form>
  );
}

/** "Cancel plan": opens Stripe's cancel page for the subscription directly (src/app/cancel-actions.ts). */
export function CancelPlanButton({ t }: { t: string }) {
  const [state, action, pending] = useActionState(cancelPlanAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <label htmlFor="cancel-reason" className="block text-sm font-medium text-ink">Why are you canceling? <span className="font-normal text-slate">(optional)</span></label>
      <select id="cancel-reason" name="reason" defaultValue="" className={`${field} mb-3 mt-1 max-w-sm`}>
        <option value="">Prefer not to say</option>
        {CANCEL_REASONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <p className="mb-3 text-sm text-slate">We keep your answer without your address, to improve the plan.</p>
      <button disabled={pending} className={secondary}>{pending ? "Opening Stripe…" : "Cancel plan"}</button>
      <Message state={state} />
    </form>
  );
}

/**
 * "Delete my account" (src/app/delete-account-actions.ts): a tick box the browser requires before it submits;
 * the action checks it again. On success the action signs this browser out and opens /account/deleted.
 */
export function DeleteAccountForm({ t }: { t: string }) {
  const [state, action, pending] = useActionState(deleteAccountAction, initial);
  return (
    <form action={action} className="mt-4">
      <input type="hidden" name="t" value={t} />
      {/* Box and words on one left edge with the button below them; the whole label is the tap area. */}
      <label className="flex min-h-11 items-center gap-2.5 text-[0.95rem] text-ink">
        <input type="checkbox" name="confirm" required className="h-4 w-4 shrink-0 accent-[var(--color-brand)]" />
        I understand this can&apos;t be undone
      </label>
      <button disabled={pending} className={`${secondary} mt-2`}>{pending ? "Deleting…" : "Delete my account"}</button>
      <Message state={state} />
    </form>
  );
}

/** Opens the checkout page with this address's terms (the free trial, or no second one). */
/** `gold`: the free trial (gold is the trial and Premium colour everywhere on the site). */
export function RestartPlanButton({ t, label = "Restart daily alerts", gold }: { t: string; label?: string; gold?: boolean }) {
  const [state, action, pending] = useActionState(restartPlanAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <button disabled={pending} className={gold ? "btn btn-gold disabled:opacity-60" : primary}>{pending ? "Opening…" : label}</button>
      <Message state={state} />
    </form>
  );
}

export function AccountUnsubscribe({ t, unsubscribed, paying }: { t: string; unsubscribed: boolean; paying: boolean }) {
  const [state, action, pending] = useActionState(unsubscribed ? resubscribeAction : accountUnsubscribeAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      {unsubscribed ? (
        <p className="mb-3 text-[0.95rem] text-slate">You&apos;re unsubscribed: we don&apos;t send you any emails.{paying ? " Your plan is still running: see “Cancel your plan” above if you no longer want it." : ""}</p>
      ) : (
        <p className="mb-3 text-[0.95rem] text-slate">Stops every email from us.{paying ? " It doesn't cancel your plan." : ""}</p>
      )}
      <button disabled={pending} className={secondary}>{pending ? "Saving…" : unsubscribed ? "Turn emails back on" : "Unsubscribe from all emails"}</button>
      <Message state={state} />
    </form>
  );
}

/**
 * "Email me my account link" (/account/login). `intent: "cancel"` is the same request worded for
 * cancelling: the email (worded for it too) links to the account page, where "Cancel plan" cancels.
 */
export function AccountLinkForm({ intent = "manage" }: { intent?: "manage" | "cancel" }) {
  const [state, action, pending] = useActionState(accountLinkAction, initial);
  const id = `login-email-${intent}`;
  if (state.status === "success") return <p role="status" className="rounded-xl bg-remote-bg p-5 text-[1.02rem] leading-relaxed text-ink">{state.message}</p>;
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="intent" value={intent} />
      {/* The page to come back to ("?next=" on the sign-in page), read in the browser so the page can stay static. */}
      <input type="hidden" name="next" ref={(el) => { if (el) el.value = new URLSearchParams(window.location.search).get("next") ?? ""; }} />
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>Leave empty<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">Email address</label>
      <input id={id} name="email" type="email" required autoComplete="email" placeholder="you@example.com" className={field} />
      <button disabled={pending} className={intent === "cancel" ? secondary.replace("px-4 py-2 text-sm", "px-5 py-2.5 text-[0.95rem]") : primary}>
        {pending ? "Sending…" : intent === "cancel" ? "Email me a link to cancel" : "Email me a sign-in link"}
      </button>
      <Message state={state} />
    </form>
  );
}

/** After "Sign out on all devices" (?signedout=) or an old sign-in link (?signin=): what happened, read in the browser so the page stays static. */
export function SignedOutAllNote() {
  const [state, setState] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address after the static page loads.
    setState(q.get("signedout") ?? (q.get("signin") ? `signin-${q.get("signin")}` : q.get("old") ? "old-link" : null));
  }, []);
  // A button from an email sent before sign-in links (src/proxy.ts sends it here).
  if (state === "old-link") {
    return (
      <p role="status" className="mt-4 rounded-xl border border-[#f0d9b5] bg-signal-bg p-4 text-ink">
        Links in older emails no longer sign in. Enter your address below and we&apos;ll email you a new sign-in link.
      </p>
    );
  }
  if (state === "signin-expired" || state === "signin-error") {
    return (
      <p role="status" className="mt-4 rounded-xl border border-[#f0d9b5] bg-signal-bg p-4 text-ink">
        {state === "signin-expired"
          ? "That sign-in link has expired. Ask for a new one below."
          : "We couldn't sign you in just now. Please try the link again in a few minutes, or ask for a new one below."}
      </p>
    );
  }
  if (state === "failed") {
    return (
      <p role="status" className="mt-4 rounded-xl border border-[#f0d9b5] bg-signal-bg p-4 text-ink">
        We couldn&apos;t sign you out on all devices just now. Open your account and try again in a few minutes.
      </p>
    );
  }
  if (state !== "all") return null;
  return (
    <p role="status" className="mt-4 rounded-xl bg-remote-bg p-4 text-ink">
      You&apos;re signed out on all devices, and sign-in links from your older emails no longer work. Ask for a new sign-in link below.
    </p>
  );
}
