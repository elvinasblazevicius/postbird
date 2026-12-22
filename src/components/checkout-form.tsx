"use client";

import siteConfig from "@site-config";

/**
 * The "Start free trial" form when billing is live: plan, email, then Stripe's checkout page (the
 * server prepares it; the browser goes there). Stripe sends the browser back to /checkout/done or,
 * if the visitor leaves, /checkout/closed (src/app/checkout). Nothing from Stripe loads on this
 * site's pages.
 */
import Link from "next/link";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { checkoutDoneAction, continueCheckoutAction, metaCheckoutAction, resumeCheckoutAction, startCheckoutAction, type CheckoutState } from "@/app/billing-actions";
import {
  CARD_STATEMENT_LINE, chargeLine, CHECK_INBOX_FIRST, DEFAULT_PLAN, CONFIRM_FIRST_DONE, NO_TRIAL_RENEWAL_ACK, noTrialButton, noTrialLine, ONE_TRIAL_SHORT, planOptions, planPriceNumber, RENEWING, RENEWS,
  TAX_LINE, TRIAL_CONFIRM_NOTE, TRIAL_RENEWAL_ACK, TRIAL_TERMS, trialButton, trialSummary, type PlanChoiceValue,
} from "@/lib/early-access-copy";
import { adConversion, AttributionField, metaMatchValue } from "./ads";

const initial: CheckoutState = { status: "idle", message: "" };

/** Once the server has prepared Stripe's checkout page, go there (once per prepared checkout). */
function useGoToCheckout(state: CheckoutState) {
  const went = useRef<string | null>(null);
  useEffect(() => {
    if (state.status !== "ready" || went.current === state.ref) return;
    went.current = state.ref;
    window.location.assign(state.url);
  }, [state]);
  // Back from Stripe's page with the browser's back button: the page comes back as it was left
  // (busy), so it is loaded afresh instead.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (e.persisted && went.current) window.location.reload();
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
}

/** confirmFirst: the address still has to be confirmed from the inbox before alerts start (the public trial form). */
type Done = { accountUrl: string | null; trial: boolean; confirmFirst: boolean };

/** After checkout: the trial (or plan) has started; the account link, or where it will come from. */
function DoneBox({ phase, dark }: { phase: Done; dark: boolean }) {
  if (phase.confirmFirst) {
    // The public form: the address isn't proven yet, so alerts wait for its confirmation.
    return (
      <div role="status" className={`rounded-xl p-5 text-[1.02rem] leading-relaxed ${dark ? "bg-white/10 text-white" : "bg-remote-bg text-ink"}`}>
        <p className="font-semibold">{CHECK_INBOX_FIRST}</p>
        <p className="mt-2">{phase.trial ? `Your ${siteConfig.premium.trialDays}-day trial is running now. ${CONFIRM_FIRST_DONE}` : "Your plan has started."}</p>
        <p className="mt-3">
          <Link href="/jobs" className={`font-semibold underline ${dark ? "text-white" : "text-accent"}`}>Keep browsing jobs</Link>
        </p>
      </div>
    );
  }
  return (
    <div role="status" className={`rounded-xl p-5 text-[1.02rem] leading-relaxed ${dark ? "bg-white/10 text-white" : "bg-remote-bg text-ink"}`}>
      <p className="font-semibold">{phase.trial ? "Your free trial has started." : "Your plan has started."}</p>
      {phase.accountUrl ? (
        <p className="mt-2">
          Your first alert arrives with the next round of new vacancies.{" "}
          <a href={phase.accountUrl} className={`font-semibold underline ${dark ? "text-white" : "text-accent"}`}>Open your account</a> to add searches or choose daily or weekly emails.
        </p>
      ) : (
        <p className="mt-2">We&apos;ve emailed you a link to sign in to your account, where you can add searches, choose daily or weekly emails and manage billing. Your first alert arrives with the next round of new vacancies.</p>
      )}
      <p className="mt-3">
        <Link href="/jobs" className={`font-semibold underline ${dark ? "text-white" : "text-accent"}`}>Keep browsing jobs</Link>
      </p>
    </div>
  );
}

/**
 * The plan choice (the one chosen on /pricing, else 3 months). On light pages the chosen plan turns into
 * the Premium card's look (deep navy with a gold edge, as on /pricing); the other stays white. One badge
 * per card at most ("Save 33%"), and each card says what is charged and when, so the 3-month total
 * is in view next to its per-month price.
 */
function PlanChoice({ dark, compact, plan, setPlan, locked = false, trial }: { dark: boolean; compact: boolean; plan: PlanChoiceValue; setPlan: (p: PlanChoiceValue) => void; locked?: boolean; trial: boolean }) {
  const plans = planOptions();
  return (
    <fieldset className="mb-4" disabled={locked}>
      <legend className={`mb-2 block text-sm font-medium ${dark ? "text-white/90" : "text-ink"}`}>Choose your plan</legend>
      {/* Room above each card for the "Best value" badge that sits on its top edge (also when the cards stack on phones). */}
      {/* Side by side, also on phones (two short cards rather than a screen of stacked ones). */}
      <div className={`grid gap-x-2 gap-y-5 pt-3 sm:gap-x-3 ${compact ? "@md:grid-cols-2" : "grid-cols-2"}`}>
        {plans.map((p) => (
          <label
            key={p.value}
            className={`group relative flex cursor-pointer flex-col rounded-xl border-2 px-3 pb-3 pt-4 transition-colors sm:px-4 sm:pb-3.5 ${
              dark
                ? "border-white/25 text-white has-[:checked]:border-[var(--highlight)] has-[:checked]:bg-white/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white/70"
                : "border-rule bg-paper text-ink hover:border-gold has-[:checked]:border-gold has-[:checked]:bg-[#0A2566] has-[:checked]:text-white has-[:checked]:shadow-[0_8px_22px_rgba(10,37,102,0.25)] has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-[var(--accent)] has-[:focus-visible]:ring-offset-2"
            }`}
          >
            {p.note ? (
              <span className="absolute -top-3 left-3 rounded-full bg-gold px-2.5 py-0.5 text-xs font-bold tracking-wide text-ink shadow-sm sm:left-4">{p.note}</span>
            ) : null}
            <span className="flex items-center justify-between gap-2">
              <span className="font-semibold">{p.label}</span>
              <input type="radio" name="plan" value={p.value} checked={plan === p.value} onChange={() => setPlan(p.value)} className={`h-4 w-4 ${dark ? "accent-[var(--highlight)]" : "accent-[var(--accent)] checked:accent-[var(--gold)]"}`} />
            </span>
            <span className="mt-1.5 flex flex-wrap items-baseline gap-x-1">
              <span className="font-display text-[1.6rem] font-semibold leading-none sm:text-3xl">{p.price}</span>
              <span className={`text-sm max-[440px]:basis-full ${dark ? "text-white/90" : "text-slate group-has-[:checked]:text-[#c9d7f5]"}`}>{p.per}</span>
            </span>
            <span className="mt-1.5 text-sm">
              {p.perMonth ? <span className={`font-semibold ${dark ? "text-white" : "text-ink group-has-[:checked]:text-gold"}`}>{p.perMonth}</span>
                : <span className={dark ? "text-white/90" : "text-slate group-has-[:checked]:text-[#c9d7f5]"}>{p.detail}, cancel any time</span>}
            </span>
            <span data-charge-line="" className={`mt-auto pt-1 text-sm ${dark ? "text-white/90" : "text-slate group-has-[:checked]:text-[#c9d7f5]"}`}>{chargeLine(p.price, trial)}, cancel any time</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The terms, then the required "renews automatically" checkbox (the browser won't submit the form
 * without it; the button stays enabled; its label is the consent), then the button. With a trial:
 * one summary line ("$0 today · trial ends … · then … until you cancel"), the renewal and
 * cancellation facts in view (and, on the public form, that the address must be confirmed), and
 * the smaller print (tax, one trial per address, card statement) in a "Details" disclosure.
 * `confirmNote`: the public trial form, where the address still has to be confirmed (TRIAL_CONFIRM_NOTE).
 */
function TermsAndButton({ dark, trial, plan, trialEnds, busy, label, type = "submit", onClick, confirmNote = false }: {
  dark: boolean; trial: boolean; plan: "monthly" | "quarterly"; trialEnds: string | null; busy: boolean; label: string; type?: "submit" | "button"; onClick?: () => void; confirmNote?: boolean;
}) {
  const ackId = useId();
  const muted = dark ? "text-white/85" : "text-slate";
  const strong = dark ? "text-white" : "text-ink";
  const links = (
    <>
      <Link href="/terms#subscriptions" className="underline">Subscription terms</Link> ·{" "}
      <Link href="/privacy" className="underline">Privacy</Link> ·{" "}
      <Link href="/refunds" className="underline">Refunds</Link>
    </>
  );
  // Bold "renews automatically" / "renewing automatically" wherever the terms say it.
  const bolded = (text: string, bold: string) => {
    const [before, after = ""] = text.split(bold);
    return <>{before}<strong className={strong}>{bold}</strong>{after}</>;
  };
  return (
    <>
      {/* The terms come before the button, so they are read before starting. */}
      {trial ? (
        <>
          <p className={`mt-3 text-[0.95rem] font-semibold ${strong}`} aria-live="polite">{trialSummary(plan, trialEnds)}</p>
          <p className={`mt-1 text-sm ${muted}`}>
            {bolded(TRIAL_TERMS, RENEWS)}{confirmNote ? ` ${TRIAL_CONFIRM_NOTE}` : ""} {links}
          </p>
        </>
      ) : (
        <p className={`mt-3 text-sm ${muted}`} aria-live="polite">
          {bolded(noTrialLine(plan), RENEWING)} {links}
        </p>
      )}
      <details className={`group/details mt-2 text-xs ${dark ? "text-white/90" : "text-slate"}`}>
        <summary className={`inline-flex cursor-pointer list-none items-center gap-1 py-1 font-medium underline-offset-2 hover:underline [&::-webkit-details-marker]:hidden ${dark ? "text-white" : "text-accent"}`}>
          Details
          <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 transition-transform group-open/details:rotate-180" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
        </summary>
        <ul className="mt-1 list-disc space-y-1 pl-4">
          <li>{TAX_LINE}</li>
          {trial ? <li>{ONE_TRIAL_SHORT}</li> : null}
          <li>{CARD_STATEMENT_LINE}</li>
        </ul>
      </details>
      <div className="mt-3 flex items-start gap-2">
        <input
          id={ackId}
          name="renewal_ack"
          type="checkbox"
          required
          className={`mt-0.5 h-4 w-4 shrink-0 ${dark ? "accent-[var(--highlight)]" : "accent-[var(--accent)]"}`}
        />
        <label htmlFor={ackId} className={`text-sm ${dark ? "text-white/90" : "text-ink"}`}>{trial ? TRIAL_RENEWAL_ACK : NO_TRIAL_RENEWAL_ACK}</label>
      </div>
      <div className="mt-3">
        <button
          type={type}
          onClick={onClick}
          disabled={busy}
          // Gold on the dark card and on the light page alike: starting the trial is the Premium action, drawn one way everywhere.
          className="btn btn-gold w-full"
        >
          {label}
        </button>
      </div>
    </>
  );
}

/** The trial's last day (or `daysBefore` it: the reminder email), worked out in the browser (the visitor's own date and time zone). */
function useTrialEnds(daysBefore = 0) {
  const [trialEnds, setTrialEnds] = useState<string | null>(null);
  useEffect(() => {
    const d = new Date(Date.now() + (siteConfig.premium.trialDays - daysBefore) * 86_400_000);
    const t = setTimeout(() => setTrialEnds(d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })), 0);
    return () => clearTimeout(t);
  }, [daysBefore]);
  return trialEnds;
}

/**
 * Plan choice (the plan chosen on /pricing, else 3 months), email, and
 * "Start 14-day free trial". `compact` is the one-line version used in the
 * small sign-up boxes; `tone="dark"` for coloured backgrounds. A confirmed
 * address, or one that has or had a plan, gets "check your inbox" and the next
 * step by email, the same reply whichever it is.
 */
export function TrialCheckoutForm({ source, search, compact = false, tone = "light", watch, defaultPlan = DEFAULT_PLAN }: { source: string; search?: string; compact?: boolean; tone?: "light" | "dark"; watch?: React.ReactNode; /** The plan chosen on /pricing (?plan=). */ defaultPlan?: PlanChoiceValue }) {
  const [state, action, pending] = useActionState(startCheckoutAction, initial);
  const dark = tone === "dark";
  const [plan, setPlan] = useState<PlanChoiceValue>(defaultPlan);
  const trialEnds = useTrialEnds();
  const reminder = useTrialEnds(3);
  useGoToCheckout(state);

  const box = dark ? "bg-white/10 text-white" : "bg-remote-bg text-ink";
  if (state.status === "inbox") {
    return <p role="status" className={`rounded-xl p-5 text-[1.02rem] leading-relaxed ${box}`}>{state.message}</p>;
  }

  const error = state.status === "error" ? state.message : null;
  // Prepared: the browser is on its way to Stripe's page.
  const going = state.status === "ready";
  const field = `field min-w-0 ${dark ? "border-white/25 bg-white" : ""}`;
  const id = (k: string) => `trial-${k}-${source}`;

  return (
    <form action={action} className="@container w-full">
      <input type="hidden" name="source" value={source} />
      {search ? <input type="hidden" name="search" value={search} /> : null}
      <AttributionField />
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>Leave empty<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      {watch ? <div className="mb-4 sm:mb-6">{watch}</div> : null}
      <PlanChoice dark={dark} compact={compact} plan={plan} setPlan={setPlan} trial />
      <label htmlFor={id("email")} className={`mb-1.5 block text-sm font-medium ${dark ? "text-white/90" : "text-ink"}`}>Email address</label>
      <input id={id("email")} name="email" type="email" required autoComplete="email" placeholder="you@example.com" className={field} />
      <TermsAndButton dark={dark} trial confirmNote plan={plan} trialEnds={trialEnds} busy={pending || going} label={pending ? "Preparing…" : going ? "Opening checkout…" : trialButton} />
      {error ? <p role="alert" className={`mt-2 text-sm ${dark ? "text-[#ffd7d7]" : "text-[#9b1c1c]"}`}>{error}</p> : null}
      <ul className={`mt-3 space-y-1 text-xs ${dark ? "text-white/90" : "text-slate"}`}>
        <li className="flex items-start gap-1.5">
          <svg viewBox="0 0 16 16" className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true"><path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v6.5h-9z" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
          Next: your card on Stripe&apos;s secure checkout page. Nothing is charged today.
        </li>
        <li className="flex items-start gap-1.5">
          <svg viewBox="0 0 16 16" className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
          {reminder ? `We email you on ${reminder}, 3 days before your trial ends.` : "We email you 3 days before your trial ends."}
        </li>
        <li className="flex items-start gap-1.5">
          <svg viewBox="0 0 16 16" className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
          Full refund if you ask within 14 days of any charge, no questions asked.
        </li>
      </ul>
    </form>
  );
}

/**
 * The continue page (/account/continue, from the emailed checkout link): the
 * plan choice and the terms for this address (`trial` false: it has had a free
 * trial before), then Stripe's checkout page. The button uses the link up.
 */
export function ContinueCheckoutForm({ token, trial, defaultPlan }: { token: string; trial: boolean; defaultPlan: "monthly" | "quarterly" }) {
  const [state, action, pending] = useActionState(continueCheckoutAction, initial);
  const [plan, setPlan] = useState<"monthly" | "quarterly">(defaultPlan);
  const trialEnds = useTrialEnds();
  useGoToCheckout(state);

  const ready = state.status === "ready" ? state : null;
  const error = state.status === "error" ? state.message : null;
  const label = pending ? "Preparing…" : ready ? "Opening checkout…" : trial ? trialButton : noTrialButton;

  return (
    <form action={action} className="@container w-full">
      <input type="hidden" name="token" value={token} />
      <PlanChoice dark={false} compact={false} plan={ready ? ready.plan : plan} setPlan={setPlan} locked={Boolean(ready)} trial={ready ? ready.trial : trial} />
      <TermsAndButton dark={false} trial={ready ? ready.trial : trial} plan={ready ? ready.plan : plan} trialEnds={trialEnds} busy={pending || Boolean(ready)} label={label} />
      {error ? <p role="alert" className="mt-2 text-sm text-[#9b1c1c]">{error}</p> : null}
      <p className="mt-3 flex items-center gap-1.5 text-xs text-slate">
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true"><path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v6.5h-9z" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
        Secure checkout by Stripe · Cancel any time from your account
      </p>
    </form>
  );
}

/**
 * The page Stripe sends the browser to after a completed checkout (/checkout/done): the
 * conversion (once per checkout, here only: the page is reached after paying), then the account
 * link as soon as the webhook has linked the plan, or where it will come from.
 */
export function CheckoutDone({ checkoutRef, plan, trial, confirmFirst }: { checkoutRef: string; plan: "monthly" | "quarterly"; trial: boolean; confirmFirst: boolean }) {
  const [done, setDone] = useState<Done>({ accountUrl: null, trial, confirmFirst });
  useEffect(() => {
    let counted = false;
    try {
      counted = sessionStorage.getItem(`checkout-done:${checkoutRef}`) === "1";
      sessionStorage.setItem(`checkout-done:${checkoutRef}`, "1");
    } catch { /* storage blocked: counted once per page load */ }
    if (!counted) {
      // The same conversion from the server (Meta Conversions API), with this event's id; before adConversion, which starts a new id.
      void metaCheckoutAction(checkoutRef, trial, metaMatchValue()).catch(() => {});
      // "begin_trial" is the Microsoft Ads conversion for a trial; a plan paid straight away is a purchase
      // (Meta: StartTrial / Purchase, the purchase with the plan's US-dollar price from site.config.ts).
      adConversion(trial ? "begin_trial" : "purchase", { event_category: "premium", event_label: "checkout" },
        trial ? undefined : { value: planPriceNumber(plan === "quarterly" ? "quarter" : "month"), currency: "USD" });
    }
    // An address that still has to be confirmed gets its account link by email after confirming.
    // Otherwise the webhook usually lands within seconds; until then the link comes by email.
    if (confirmFirst) return;
    let live = true;
    void (async () => {
      for (let i = 0; i < 6 && live; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const res = await checkoutDoneAction(checkoutRef).catch(() => null);
        if (res?.accountUrl && live) return setDone({ accountUrl: res.accountUrl, trial, confirmFirst });
        if (res?.linked) return;
      }
    })();
    return () => {
      live = false;
    };
  }, [checkoutRef, plan, trial, confirmFirst]);
  return <DoneBox phase={done} dark={false} />;
}

/** "Return to checkout" on /checkout/closed: a fresh Stripe checkout page for the same checkout. */
export function ResumeCheckoutButton({ checkoutRef }: { checkoutRef: string }) {
  const [state, action, pending] = useActionState(resumeCheckoutAction, initial);
  // Back from Stripe's page with the back button: load afresh rather than show a busy button.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  return (
    <form action={action}>
      <input type="hidden" name="ref" value={checkoutRef} />
      <button type="submit" disabled={pending} className="btn btn-gold">{pending ? "Opening checkout…" : "Return to checkout"}</button>
      {state.status === "error" ? <p role="alert" className="mt-2 text-sm text-[#9b1c1c]">{state.message}</p> : null}
    </form>
  );
}
