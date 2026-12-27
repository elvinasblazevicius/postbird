"use client";

/** Forms on the account page (/account) and "Email me my account link" (/account/login). */
import { useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "@/app/actions";
import { cancelPlanAction } from "@/app/cancel-actions";
import { deleteAccountAction, deleteWhenPlanEndsAction, keepAccountAction } from "@/app/delete-account-actions";
import { ALERT_NAME_MAX } from "@/lib/alert-name";
import { CANCEL_REASONS } from "@/lib/cancel-reasons";
import { MAX_SAVED_SEARCHES } from "@/lib/saved-search-limit";
import siteConfig from "@site-config";
import {
  accountLinkAction, accountUnsubscribeAction, saveSearchFromJobsAction, frequencyAction, portalAction, removeSearchAction, renameFromJobsAction, renameSearchAction, restartPlanAction,
  followSearchAction, restoreSearchAction, resubscribeAction, startWeeklyAction,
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

/**
 * A message after an action whose button goes away with what it removed (an alert, the CV): the page is drawn again
 * without it, so the message is shown here, in a place that stays (one per section, `area`), with an Undo when there
 * is one. The button sends it with notify() before the page is drawn again.
 */
type Notice = { area: string; message: string; undo?: { t: string; search: string; name: string | null; at: string } };
const NOTICE_EVENT = "pb:account-notice";

export function notify(n: Notice) {
  window.dispatchEvent(new CustomEvent<Notice>(NOTICE_EVENT, { detail: n }));
}

export function AccountNotice({ area }: { area: string }) {
  const [notice, setNotice] = useState<(Notice & { n: number }) | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Notice>).detail;
      if (d?.area === area) setNotice((prev) => ({ ...d, n: (prev?.n ?? 0) + 1 }));
    };
    window.addEventListener(NOTICE_EVENT, on);
    return () => window.removeEventListener(NOTICE_EVENT, on);
  }, [area]);
  // One live region, always there, so screen readers hear the message when it appears. Each message is drawn afresh (key).
  return <div role="status">{notice ? <NoticeBody key={notice.n} notice={notice} onClose={() => setNotice(null)} /> : null}</div>;
}

function NoticeBody({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  const [state, action, pending] = useActionState(restoreSearchAction, initial);
  const undone = state.status === "success";
  // The pressed button went away with its row: the keyboard goes on at the message.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={box} tabIndex={-1} className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-remote-bg px-4 py-1.5 text-[0.95rem] text-ink outline-none">
      <span className="py-1.5">{undone ? state.message : notice.message}</span>
      {notice.undo && !undone ? (
        <form action={action}>
          <input type="hidden" name="t" value={notice.undo.t} />
          <input type="hidden" name="search" value={notice.undo.search} />
          <input type="hidden" name="name" value={notice.undo.name ?? ""} />
          <input type="hidden" name="at" value={notice.undo.at} />
          <button disabled={pending} className="min-h-11 font-semibold text-accent underline underline-offset-2 disabled:opacity-60">{pending ? "Adding it back…" : "Undo"}</button>
        </form>
      ) : null}
      <button type="button" onClick={onClose} aria-label="Close this message" className="ml-auto min-h-11 text-sm text-slate underline underline-offset-2">Close</button>
      {state.status === "error" ? <div className="basis-full"><Message state={state} /></div> : null}
    </div>
  );
}

/**
 * "Remove" an alert: the message (with Undo) goes to the alerts section's AccountNotice, since this row goes away.
 * `name`: what the alert is called, so screen readers hear which one ("Remove alert: …"); `search` and `alertName`:
 * what Undo adds back, `at` its place in the list (when it was saved).
 */
export function RemoveSearchButton({ t, id, name, search, alertName, at }: { t: string; id: number; name?: string; search: string; alertName: string | null; at: string }) {
  const [state, action, pending] = useActionState(async (prev: FormState, form: FormData) => {
    const r = await removeSearchAction(prev, form);
    if (r.status === "success") notify({ area: "alerts", message: name ? `Alert removed: ${name}.` : r.message, undo: { t, search, name: alertName, at } });
    return r;
  }, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <input type="hidden" name="id" value={String(id)} />
      <button disabled={pending} aria-label={name ? `Remove alert: ${name}` : undefined} className={secondary}>{pending ? "Removing…" : "Remove"}</button>
      {state.status === "error" ? <Message state={state} /> : null}
    </form>
  );
}

/** "Follow this one" beside a paused alert: the message goes to the section's AccountNotice, since the button goes away. */
export function FollowSearchButton({ t, id, name }: { t: string; id: number; name: string }) {
  const [state, action, pending] = useActionState(async (prev: FormState, form: FormData) => {
    const r = await followSearchAction(prev, form);
    if (r.status === "success") notify({ area: "alerts", message: `Your free email now follows ${name}.` });
    return r;
  }, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <input type="hidden" name="id" value={String(id)} />
      <button disabled={pending} aria-label={`Follow this one: ${name}`} className={secondary}>{pending ? "Changing…" : "Follow this one"}</button>
      {state.status === "error" ? <Message state={state} /> : null}
    </form>
  );
}

/** Someone whose Premium ended and never had the free email. */
export function StartWeeklyButton({ t }: { t: string }) {
  const [state, action, pending] = useActionState(startWeeklyAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <button disabled={pending} className={primary}>{pending ? "Saving…" : "Get the free Monday email"}</button>
      <Message state={state} />
    </form>
  );
}

/** Turns emails back on, from the alerts section of an unsubscribed account (the Emails section has the same). */
export function ResubscribeButton({ t }: { t: string }) {
  const [state, action, pending] = useActionState(resubscribeAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <button disabled={pending} className={primary}>{pending ? "Saving…" : "Turn emails back on"}</button>
      <Message state={state} />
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
  // The button is replaced by the choice, or the choice by the result: the keyboard goes on there.
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state.status !== "idle") answer.current?.focus({ preventScroll: true }); }, [state]);
  if (state.follows) {
    // The free plan follows one search: swap it, or get Premium.
    return (
      <div ref={answer} tabIndex={-1} className="mt-3 rounded-xl border border-sky-rule bg-paper p-4 text-ink outline-none">
        <p role="alert" className="text-[0.95rem]">{state.message} Now it&apos;s <strong>{state.follows}</strong>.</p>
        <form action={action} className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <input type="hidden" name="search" value={search} />
          <input type="hidden" name="instead" value="1" />
          <button disabled={pending} className={primary}>{pending ? "Changing…" : "Follow this search instead"}</button>
          <a href="/pricing" className="inline-flex min-h-11 items-center text-[0.95rem] font-medium text-accent underline underline-offset-2">Follow up to {MAX_SAVED_SEARCHES} with {siteConfig.premium.name}</a>
        </form>
      </div>
    );
  }
  return (
    <form action={action} className="mt-3">
      <input type="hidden" name="search" value={search} />
      <button disabled={pending || state.status === "success"} className={primary}>
        {pending ? "Adding…" : state.status === "success" ? "Added" : "Add this search to my alerts"}
      </button>
      <div ref={answer} tabIndex={-1} className="outline-none"><Message state={state} /></div>
      {state.status === "success" ? (
        <p className="mt-1 text-sm"><a href="/account" className="text-accent underline underline-offset-2">See your alerts</a></p>
      ) : null}
    </form>
  );
}

/** The alert being edited (from "Edit" on the account page), kept for this tab while its search changes. */
const EDIT_KEY = "pb_edit_alert";
/** name: what the member calls the alert; named: it has a name of its own (not only its search in words). */
type Editing = { id: string; name: string; named?: boolean };

function readEditing(): Editing | null {
  try {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("edit");
    if (id && /^\d{1,12}$/.test(id)) {
      const e = { id, name: (q.get("editname") ?? "").slice(0, 200), named: q.get("named") === "1" };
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

/** While an alert is edited, the page's "Email me new jobs…" offers are hidden (html[data-editing-alert], globals.css): they would add a second alert. */
function markEditing(on: boolean) {
  if (on) document.documentElement.setAttribute("data-editing-alert", "");
  else document.documentElement.removeAttribute("data-editing-alert");
}

/** After an alert's search changed: keep its name or give it another (empty: its new search in words). */
function RenameAfterEdit({ editing, description }: { editing: Editing; description?: string | null }) {
  const [state, action, pending] = useActionState(renameFromJobsAction, initial);
  const fieldId = `edit-rename-${editing.id}`;
  if (state.status === "success") return <p role="status" className="mt-2 text-[0.95rem] text-ink">{state.message}</p>;
  return (
    <form action={action} className="mt-3 flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={editing.id} />
      <div className="min-w-0 flex-1 basis-56">
        <label htmlFor={fieldId} className="mb-1 block text-sm font-medium text-ink">
          {editing.named ? "Its search changed. Rename it?" : "Give it a name?"} <span className="font-normal text-slate">(optional)</span>
        </label>
        <input id={fieldId} name="name" type="text" defaultValue={editing.named ? editing.name : ""} maxLength={ALERT_NAME_MAX} placeholder={description ?? "e.g. Data jobs in East Africa"} autoComplete="off" className={field} />
      </div>
      <button disabled={pending} className={secondary}>{pending ? "Saving…" : "Save name"}</button>
      {state.status === "error" ? <div className="basis-full"><Message state={state} /></div> : null}
    </form>
  );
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
  // The page's alert offers stay hidden only while the edit bar offers saving (not once it's saved or stopped).
  const offering = Boolean(editing) && state.status !== "success" && !(state.status === "error" && state.message === "gone");
  useEffect(() => {
    markEditing(offering);
    return () => markEditing(false);
  }, [offering]);
  // Done once it is saved, or the alert no longer exists; after any other error the visitor can try again.
  useEffect(() => {
    if (state.status === "success" || (state.status === "error" && state.message === "gone")) stopEditing();
  }, [state.status, state.message]);
  if (!editing) return null;
  const gone = state.status === "error" && state.message === "gone";
  return (
    <div data-signed-in-only="" role="region" aria-label="Editing an alert" className="mb-5 rounded-xl border border-accent/40 bg-tint p-4">
      {state.status === "success" ? (
        <div>
          <p className="text-[0.95rem] text-ink" role="status">
            {state.message} <a href="/account#alerts" className="font-medium text-accent underline underline-offset-2">See your alerts</a>
          </p>
          {/* Its search changed in place (not merged into another alert, nor unchanged): offer to rename it. */}
          {state.message.startsWith("Alert updated") ? <RenameAfterEdit editing={editing} description={description} /> : null}
        </div>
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

/**
 * "Delete my account when my plan ends" (src/app/delete-account-actions.ts), for a running paid plan: the tick box
 * says what happens (the plan is canceled at its end, then the account is deleted). `endsOn`: the date, as words;
 * `canceled`: the plan is already set to end.
 */
export function DeleteWhenPlanEndsForm({ t, endsOn, canceled }: { t: string; endsOn: string | null; canceled: boolean }) {
  // The page is drawn again with the new state: the message goes to the section's AccountNotice.
  const [state, action, pending] = useActionState(async (prev: FormState, form: FormData) => {
    const r = await deleteWhenPlanEndsAction(prev, form);
    if (r.status === "success") notify({ area: "delete", message: r.message });
    return r;
  }, initial);
  return (
    <form action={action} className="mt-4">
      <input type="hidden" name="t" value={t} />
      <label className="flex min-h-11 items-start gap-2.5 py-2 text-[0.95rem] text-ink">
        <input type="checkbox" name="confirm" required className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-brand)]" />
        <span>
          {canceled ? "Delete my account" : "Cancel my plan so it doesn't renew, and delete my account"} and everything in it when the plan ends{endsOn ? ` on ${endsOn}` : ""}.
          Once it&apos;s deleted, it can&apos;t be undone.
        </span>
      </label>
      <button disabled={pending} className={`${secondary} mt-2`}>{pending ? "Saving…" : "Delete my account when my plan ends"}</button>
      {state.status === "error" ? <Message state={state} /> : null}
    </form>
  );
}

/** "Keep my account": takes back "Delete my account when my plan ends". */
export function KeepAccountButton({ t }: { t: string }) {
  const [state, action, pending] = useActionState(async (prev: FormState, form: FormData) => {
    const r = await keepAccountAction(prev, form);
    if (r.status === "success") notify({ area: "delete", message: r.message });
    return r;
  }, initial);
  return (
    <form action={action} className="mt-3">
      <input type="hidden" name="t" value={t} />
      <button disabled={pending} className={secondary}>{pending ? "Saving…" : "Keep my account"}</button>
      {state.status === "error" ? <Message state={state} /> : null}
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

/** After "Sign out" (?signedout=1), "Sign out on all devices" (?signedout=all) or an old sign-in link (?signin=): what happened, read in the browser so the page stays static. */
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
  // "Sign out" on the account page: this browser only.
  if (state === "1") {
    return (
      <p role="status" className="mt-4 rounded-xl bg-remote-bg p-4 text-ink">
        You&apos;re signed out on this browser. To sign in again, ask for a sign-in link below.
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
