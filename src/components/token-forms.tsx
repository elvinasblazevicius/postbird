"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { confirmAction, stopSearchAction, unsubscribeAction, type FormState } from "@/app/actions";
import { alertSignupAction } from "@/app/alert-actions";
import { unsubscribeCancelLinkAction, unsubscribeSignInLinkAction } from "@/app/billing-actions";
import siteConfig from "@site-config";
import { adConversion, AttributionField } from "./ads";
import { EarlyAccessDone } from "./early-access";
import { EARLY_ACCESS_BUTTON, earlyAccessLine, type PlanChoiceValue } from "@/lib/early-access-copy";
import { BILLING_LIVE } from "@/lib/billing/live";
import { MAX_SAVED_SEARCHES } from "@/lib/saved-search-limit";
import { FollowsLabel } from "./follows-label";

// The checkout form's code loads only where it is shown (billing live), not with every page that has this form.
const TrialCheckoutForm = dynamic(() => import("./checkout-form").then((m) => m.TrialCheckoutForm));

const initial: FormState = { status: "idle", message: "" };

function Result({ state }: { state: FormState }) {
  return (
    <p role={state.status === "error" ? "alert" : "status"} className={`rounded-xl p-5 text-[1.02rem] leading-relaxed ${state.status === "error" ? "bg-signal-bg text-ink" : "bg-remote-bg text-ink"}`}>
      {state.message}
      {state.link ? <>{" "}<Link href={state.link.href} className="font-semibold text-accent underline">{state.link.label}</Link></> : null}
    </p>
  );
}

/**
 * The confirmation page: opening the link from the email confirms at once, in the browser (a script
 * submits the form as soon as the page has loaded), so the person doesn't have to click a second
 * time. Email scanners that only fetch the link don't run scripts, so they never confirm on
 * someone's behalf. Without JavaScript the button is there to click. Once confirmed, the heading
 * says so and the page offers what to do next.
 */
/** `change`: the search this one would take the place of (free plan): asked first, instead of confirming by itself. `off`: no email is sent now. */
export function ConfirmForm({ token, email, change }: { token: string; email?: string; change?: { from: string; to: string; off: boolean } }) {
  const [state, action, pending] = useActionState(confirmAction, initial);
  const formRef = useRef<HTMLFormElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current || change) return;
    sent.current = true;
    formRef.current?.requestSubmit();
  }, [change]);
  if (state.status === "success") {
    // The heading says what happened: a new weekly sign-up, or only an address confirmed (a paid plan, a canceled trial).
    const kind = state.confirmed?.kind ?? "address";
    const heading = kind === "weekly" || kind === "waitlist" ? "You\u2019re signed up" : "Address confirmed";
    return (
      <>
        <h1 className="text-ink">{heading}</h1>
        <div className="mt-4"><Result state={state} /></div>
        {/* Premium: the CV is what makes the plan most useful, so it is the first thing suggested. */}
        {kind === "paid" ? (
          <div className="mt-4 rounded-xl border-2 border-gold bg-[#fff8e6] px-5 py-4">
            <p className="font-semibold text-ink">Next: add your CV</p>
            <p className="mt-0.5 text-[0.95rem] text-ink">Open your account from the email we&apos;re sending now and add your CV: AI then checks each new vacancy&apos;s requirements against it.</p>
          </div>
        ) : null}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link href="/jobs" className="btn btn-primary">Browse open jobs</Link>
          {state.confirmed?.offerDaily ? (
            <Link href="/pricing" className="btn btn-quiet">See daily alerts</Link>
          ) : null}
        </div>
      </>
    );
  }
  return (
    <>
      <h1 className="text-ink">{change ? (change.off ? "Turn your free email on?" : "Change your alert?") : "Confirm your email"}</h1>
      {change ? (
        <p className="mt-3 mb-6 text-lg text-slate">
          The free plan follows one search. {change.off ? "Your earlier one was" : "Yours is now"} <strong className="text-ink">{change.from}</strong>. Follow <strong className="text-ink">{change.to}</strong> instead?
        </p>
      ) : email ? (
        <p className="mt-3 mb-6 text-lg text-slate">
          {pending ? <>Confirming <strong className="text-ink">{email}</strong>…</> : <>Confirm that <strong className="text-ink">{email}</strong> should receive our emails.</>}
        </p>
      ) : null}
      {state.status !== "idle" ? <Result state={state} /> : (
        <form ref={formRef} action={action}>
          <input type="hidden" name="token" value={token} />
          <button disabled={pending} className="btn btn-primary">
            {pending ? "Confirming…" : change ? (change.off ? "Yes, follow this search" : "Yes, change it") : "Confirm my email"}
          </button>
          {change ? <p className="mt-4 text-[0.95rem] text-slate">{change.off ? <>Your emails are off now, and closing this page leaves them off. To keep your earlier search, <Link href="/account/login" className="text-accent underline underline-offset-2">sign in to your account</Link>.</> : "To keep your alert as it is, close this page."} {siteConfig.premium.name} follows up to {MAX_SAVED_SEARCHES} searches: <Link href="/pricing" className="text-accent underline underline-offset-2">see pricing</Link>.</p> : null}
        </form>
      )}
    </>
  );
}

export function UnsubscribeForm({ token, label = "Unsubscribe", secondary = false }: { token: string; label?: string; secondary?: boolean }) {
  const [state, action, pending] = useActionState(unsubscribeAction, initial);
  if (state.status !== "idle") return <Result state={state} />;
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <button
        disabled={pending}
        className={secondary
          ? "rounded-lg border border-rule bg-paper px-6 py-3 text-base font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60"
          : "btn btn-primary"}
      >
        {pending ? "Unsubscribing…" : label}
      </button>
    </form>
  );
}

/** "Stop this search" on the unsubscribe page: removes one saved search, keeps the rest. */
export function StopSearchForm({ token, id, label = "Stop this search", primary = false }: { token: string; id: number; label?: string; primary?: boolean }) {
  const [state, action, pending] = useActionState(stopSearchAction, initial);
  if (state.status !== "idle") return <Result state={state} />;
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="id" value={id} />
      <button
        disabled={pending}
        className={primary
          ? "btn btn-primary"
          : "min-h-11 rounded-lg border border-rule bg-paper px-4 text-sm font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60"}
      >
        {pending ? "Stopping…" : label}
      </button>
    </form>
  );
}

/**
 * The searches on "Manage your alerts": each with "Remove" while more than one is left. A removed search
 * leaves the list at once (the page's own address no longer has the link in it, so it can't be reloaded),
 * and the last one left has no button: stopping it is "Unsubscribe". `label`: the alert's name (or its
 * search in words); `detail`: its search in words, under a name. `paused`: not followed by the free plan, which
 * follows the first one left.
 */
export function ManageSearchList({ token, searches }: { token: string; searches: { id: number; label: string; detail?: string; paused?: boolean }[] }) {
  const [gone, setGone] = useState<number[]>([]);
  const left = searches.filter((s) => !gone.includes(s.id));
  return (
    <>
      <ul className="mt-3 divide-y divide-rule border-t border-rule">
        {left.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0 flex-1 text-ink">{s.label}{s.paused && s !== left[0] ? <span className="ml-2 inline-block rounded-full bg-mist px-2.5 py-0.5 align-middle text-xs font-semibold text-slate">Paused</span> : null}{s.detail ? <span className="block text-sm text-slate">{s.detail}</span> : null}</span>
            {left.length > 1 ? <RemoveSearchRow token={token} id={s.id} onDone={() => setGone((g) => [...g, s.id])} /> : null}
          </li>
        ))}
      </ul>
      <p role="status" className="mt-3 text-sm text-slate">
        {gone.length ? "Removed. " : ""}
        {left.length === 1 ? "This is your only search: to stop it, unsubscribe below." : ""}
      </p>
    </>
  );
}

function RemoveSearchRow({ token, id, onDone }: { token: string; id: number; onDone: () => void }) {
  const [state, action, pending] = useActionState(stopSearchAction, initial);
  useEffect(() => {
    if (state.status === "success") onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when this row's removal succeeded.
  }, [state.status]);
  if (state.status === "error") return <Result state={state} />;
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="id" value={id} />
      <button disabled={pending || state.status === "success"} className="min-h-11 rounded-lg border border-rule bg-paper px-4 text-sm font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60">
        {pending ? "Removing…" : "Remove"}
      </button>
    </form>
  );
}

/**
 * "Cancel my plan" on the unsubscribe page: emails the account link, worded for
 * cancelling (the unsubscribe link never changes, so it doesn't open billing).
 */
/** `quiet`: an outlined button beside another (the alerts page), saying it emails a link. */
export function CancelPlanForm({ token, quiet = false }: { token: string; quiet?: boolean }) {
  const [state, action, pending] = useActionState(unsubscribeCancelLinkAction, initial);
  if (state.status === "success") return <Result state={state} />;
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <button disabled={pending} className={quiet
        ? "rounded-lg border border-rule bg-paper px-5 py-2.5 text-[0.95rem] font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60"
        : "btn btn-primary"}>
        {pending ? "Sending…" : quiet ? "Email me a link to cancel" : "Cancel my plan"}
      </button>
      {state.status === "error" ? <p role="alert" className="mt-2 text-sm text-[#9b1c1c]">{state.message}</p> : null}
    </form>
  );
}

/** The alerts page (an alert email's link): the full account needs a sign-in link, emailed to the address. */
export function SignInLinkForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(unsubscribeSignInLinkAction, initial);
  if (state.status === "success") return <Result state={state} />;
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <button disabled={pending} className="btn btn-primary">
        {pending ? "Sending…" : "Email me a sign-in link"}
      </button>
      {state.status === "error" ? <p role="alert" className="mt-2 text-sm text-[#9b1c1c]">{state.message}</p> : null}
    </form>
  );
}

/** Under every form that asks for an email address. */
export function PrivacyNote({ className = "text-sm text-slate" }: { className?: string }) {
  return (
    <p className={className}>
      We use your address to send these emails and never sell it. <Link href="/privacy" className="underline underline-offset-2 hover:text-accent">Privacy policy</Link>
    </p>
  );
}

const field = "field";

/**
 * Paid-alerts form on /pricing/trial and /alerts: ONE form. `watch` is the optional "What should we
 * watch for?" fields (WatchFields), rendered on the server and sent with this form; `search` is a
 * search started on the jobs page. While billing is off: the early-access form of the concept test
 * (records interest, takes no payment). Once billing is live: plan, email and the Stripe checkout.
 */
export function PremiumInterestForm({ source = "pricing", search, remindJobId, watch, plan }: { source?: string; search?: string; remindJobId?: number; watch?: React.ReactNode; /** The plan chosen on /pricing (?plan=), preselected. */ plan?: PlanChoiceValue | null }) {
  if (BILLING_LIVE) return <TrialCheckoutForm source={source} search={search} watch={watch} defaultPlan={plan ?? undefined} />;
  return <EarlyAccessForm source={source} search={search} remindJobId={remindJobId} watch={watch} />;
}

function EarlyAccessForm({ source = "pricing", search, remindJobId, watch }: { source?: string; search?: string; remindJobId?: number; watch?: React.ReactNode }) {
  const [state, action, pending] = useActionState(alertSignupAction, initial);
  useEffect(() => {
    if (state.status === "success") adConversion("trial_signup", { event_category: "premium" });
  }, [state.status]);
  if (state.status === "success") return <EarlyAccessDone message={state.message} source={source} />;
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="kind" value="waitlist" />
      <input type="hidden" name="source" value={source} />
      {search ? <input type="hidden" name="search" value={search} /> : null}
      {remindJobId ? <input type="hidden" name="remind_job" value={String(remindJobId)} /> : null}
      <AttributionField />
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>Leave empty<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      {watch ? <div className="pb-2">{watch}</div> : null}
      <div>
        <label htmlFor="pi-email" className="mb-1.5 block text-sm font-medium text-ink">Email address</label>
        <input id="pi-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" className={field} />
      </div>
      <div>
        <label htmlFor="pi-note" className="mb-1.5 block text-sm font-medium text-ink">Anything else you&apos;d want from {siteConfig.premium.name}? <span className="font-normal text-slate">(optional)</span></label>
        <textarea id="pi-note" name="note" rows={3} className={field} />
      </div>
      {state.status === "error" ? <p role="alert" className="text-sm text-[#9b1c1c]">{state.message}</p> : null}
      <button disabled={pending} className="btn btn-primary w-full">
        {pending ? "Saving…" : EARLY_ACCESS_BUTTON}
      </button>
      <p className="text-sm text-slate">
        {earlyAccessLine()}
      </p>
      <PrivacyNote />
    </form>
  );
}

/** The compact form's small print. The card shows it on the line under the button, level with the other plan's (premium-card.tsx). */
export const WeeklyFormNote = () => (
  <>We email once to confirm. Unsubscribe in one click. <Link href="/privacy" className="underline underline-offset-2 hover:text-accent">Privacy</Link></>
);

/**
 * The free weekly email sign-up on /alerts: ONE form with the optional "What should we watch for?"
 * fields (`watch`, rendered on the server). Their answers become the one saved search the weekly
 * email follows ("" = the week's newest vacancies), stored when the address is confirmed.
 * The email field and button come first; the fields are folded under a native <details> (works
 * without JavaScript), open when a search was carried over (`search`, summarised as `searchLabel`
 * above the email field).
 */
export function FreeWeeklyForm({ source = "alerts-page", search, searchLabel, watch, keywords, kept, compact = false }: { source?: string; search?: string; searchLabel?: string | null; watch?: React.ReactNode; keywords?: React.ReactNode; kept?: string | null; compact?: boolean }) {
  const [state, action, pending] = useActionState(alertSignupAction, initial);
  useEffect(() => {
    // Microsoft Ads "subscribe"; Meta "Lead" (no email address or search sent).
    if (state.status === "success") adConversion("subscribe", { event_category: "alerts", event_label: source });
  }, [state.status, source]);
  if (state.status === "success") return <Result state={state} />;
  if (compact) {
    // Inside the Weekly card on /alerts: the keywords (shown), the organization and location (folded
    // under "Change"), the address and the button. A search carried over from /jobs fills them in.
    return (
      <form action={action} className="space-y-2.5">
        <input type="hidden" name="kind" value="alerts" />
        <input type="hidden" name="source" value={source} />
        {search ? <input type="hidden" name="search" value={search} /> : null}
        <AttributionField />
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>Leave empty<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label>
        </div>
        {keywords}
        {watch ? (
          // What the email will follow (updated while the fields change), with the organization and location folded away.
          <details className="group rounded-[10px] border border-sky-rule bg-paper/70 text-sm text-ink">
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-1.5 px-3 py-2 [&::-webkit-details-marker]:hidden">
              <span>Follows:</span>
              <FollowsLabel initial={searchLabel ?? "all new vacancies"} kept={kept} />
              <span className="ml-auto font-medium text-accent underline underline-offset-2 group-open:hidden">{keywords ? "Organization, location" : "Change"}</span>
              <span className="ml-auto hidden font-medium text-accent group-open:inline">Done</span>
            </summary>
            <div className="space-y-4 border-t border-sky-rule px-3 pb-3 pt-3">{watch}</div>
          </details>
        ) : null}
        <div>
          <label htmlFor="fw-email" className="mb-1 block text-sm font-medium text-ink">Email address</label>
          <input id="fw-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" className={field} />
        </div>
        {state.status === "error" ? <p role="alert" className="text-sm text-[#9b1c1c]">{state.message}</p> : null}
        <button disabled={pending} className="btn btn-primary w-full">
          {pending ? "Saving…" : "Get the free weekly email"}
        </button>
      </form>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="kind" value="alerts" />
      <input type="hidden" name="source" value={source} />
      {search ? <input type="hidden" name="search" value={search} /> : null}
      <AttributionField />
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>Leave empty<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      {searchLabel ? <p className="rounded-lg bg-mist px-3 py-2 text-sm text-ink">Your weekly email will follow your search: {searchLabel}</p> : null}
      <div>
        <label htmlFor="fw-email" className="mb-1.5 block text-sm font-medium text-ink">Email address</label>
        <input id="fw-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" className={field} />
      </div>
      {state.status === "error" ? <p role="alert" className="text-sm text-[#9b1c1c]">{state.message}</p> : null}
      <button disabled={pending} className="btn btn-primary w-full">
        {pending ? "Saving…" : "Get the free weekly email"}
      </button>
      <p className="-mt-2 text-sm text-slate">
        Run by {siteConfig.operator.name}.
      </p>
      <p className="text-sm text-slate">Free, no card and no account. We&apos;ll email you once to confirm. Unsubscribe with one click. Each email may include one short line about our paid daily alerts.</p>
      <PrivacyNote />
      {watch ? (
        <details open={Boolean(search)} className="group rounded-xl border border-rule">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-5 py-4 hover:bg-mist [&::-webkit-details-marker]:hidden">
            <span>
              <span className="block font-semibold text-ink">Narrow it down (optional)</span>
              <span className="block text-sm text-slate">Keywords, organization or location</span>
            </span>
            <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-slate transition-transform group-open:rotate-180" aria-hidden="true">
              <path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" />
            </svg>
          </summary>
          <div className="space-y-5 border-t border-rule px-5 pb-5 pt-4">
            {watch}
            {/* The same submit, so the fields can be filled in without going back up to the first button. */}
            <button disabled={pending} className="btn btn-outline w-full">
              {pending ? "Saving…" : "Get the free weekly email"}
            </button>
          </div>
        </details>
      ) : null}
    </form>
  );
}
