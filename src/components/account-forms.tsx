"use client";

/** Forms on the account page (/account) and "Email me my account link" (/account/login). */
import { useActionState, useEffect, useState } from "react";
import type { FormState } from "@/app/actions";
import { cancelPlanAction } from "@/app/cancel-actions";
import { CANCEL_REASONS } from "@/lib/cancel-reasons";
import {
  accountLinkAction, accountUnsubscribeAction, saveSearchFromJobsAction, frequencyAction, portalAction, removeSearchAction, restartPlanAction, resubscribeAction,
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

export function RemoveSearchButton({ t, id }: { t: string; id: number }) {
  const [state, action, pending] = useActionState(removeSearchAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <input type="hidden" name="id" value={String(id)} />
      <button disabled={pending} className={secondary}>{pending ? "Removing…" : "Remove"}</button>
      {state.status === "error" ? <Message state={state} /> : null}
    </form>
  );
}

/**
 * "Add this search to my alerts": the jobs page's alert panel, in a signed-in browser (see
 * saveSearchFromJobsAction). `search`: the page's search, as in its address.
 */
export function SaveSearchButton({ search }: { search: string }) {
  const [state, action, pending] = useActionState(saveSearchFromJobsAction, initial);
  // "Edit" on the account page opens this page with ?edit=<alert>: the button then saves the search over that alert.
  // Read here, not on the server, so a cached copy of the page still works.
  const [replace, setReplace] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("edit");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address after the page loads
    if (id && /^\d{1,12}$/.test(id)) setReplace(id);
  }, []);
  return (
    <form action={action} className="mt-3">
      <input type="hidden" name="search" value={search} />
      {replace ? <input type="hidden" name="replace" value={replace} /> : null}
      <button disabled={pending || state.status === "success"} className={primary}>
        {replace
          ? pending ? "Saving…" : state.status === "success" ? "Saved" : "Save changes to this alert"
          : pending ? "Adding…" : state.status === "success" ? "Added" : "Add this search to my alerts"}
      </button>
      <Message state={state} />
      {state.status === "success" ? (
        <p className="mt-1 text-sm"><a href="/account" className="text-accent underline underline-offset-2">See your alerts</a></p>
      ) : null}
    </form>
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

/** "Cancel plan": opens Paddle's cancel page for the subscription directly (src/app/cancel-actions.ts). */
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
      <button disabled={pending} className={secondary}>{pending ? "Opening Paddle…" : "Cancel plan"}</button>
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
