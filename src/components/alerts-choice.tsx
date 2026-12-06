import Link from "next/link";
import { BILLING_LIVE } from "@/lib/billing/live";
import { EARLY_ACCESS_BUTTON } from "@/lib/early-access-copy";
import { CLOSING_SOON_DAYS } from "@/lib/email-templates";
import { siteConfig } from "@/lib/site";
import { PremiumCard, premiumItems } from "./premium-card";
import { TrackedLink } from "./tracking";

/**
 * The one choice every "Get job alerts" button leads to: the free weekly email or paid daily
 * alerts, as two cards built the same way: a name and tag (Free, or the trial), one line on who
 * it's for, then how often, how many searches and the one extra (no card, or the closing-date
 * reminder). Daily is the highlighted card (white, yellow outline and button), on the right (first
 * on phones); Weekly is the light-blue card on the left (below Daily on phones, with a link at the
 * top straight to it, so the free option is never missed).
 * `searchLabel`: the search both would follow, named in the Daily card too.
 *
 * `onBand` is for the blue band on the home page; without it the cards sit on a light page.
 */
/** The green tick used in plan lists (as on /pricing). */
function Check() {
  return (
    <svg viewBox="0 0 16 16" className="mt-0.5 h-4 w-4 shrink-0 text-remote" aria-hidden="true">
      <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function AlertsChoice({ weeklyHref, trialHref, source, onBand = false, weeklyForm, searchLabel }: { weeklyHref: string; trialHref: string; source: string; onBand?: boolean; weeklyForm?: React.ReactNode; searchLabel?: string | null }) {
  const p = siteConfig.premium;
  // plans[0] is monthly, plans[1] the 3-month plan (site.config.ts).
  const [monthly, quarterly] = p.plans;
  // The two cards answer the same three questions in the same order (how often, how many searches, what else),
  // with one line on who each is for, so the choice is quick; prices and terms in one short line.
  const item = (body: React.ReactNode, key: string) => <li key={key} className="flex gap-2"><Check /><span>{body}</span></li>;
  const weekly = (
    <div id={weeklyForm ? "alert-signup" : undefined} className={`on-light flex scroll-mt-24 flex-col gap-2 rounded-[14px] border-[3px] p-4 ${onBand ? "border-[#cbe3fa] bg-[#cbe3fa]" : "border-rule/0 bg-paper ring-1 ring-rule sm:p-5"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-lg text-ink">Weekly email</strong>
        <span className="rounded-md bg-paper px-2 py-0.5 text-xs font-bold text-ink">Free</span>
      </div>
      <p className="text-[0.95rem] leading-snug text-ink">New vacancies for your searches, once a week.</p>
      <ul className="space-y-1.5 text-sm leading-snug text-tint-ink">
        {[item("Every Monday", "when"), item("As many searches as you like", "searches"), item("No card needed", "card")]}
      </ul>
      {weeklyForm ? <div className="mt-auto pt-1">{weeklyForm}</div> : (
        <Link
          href={weeklyHref}
          className="mt-auto flex min-h-11 items-center justify-center rounded-[10px] border border-brand px-4 py-2.5 text-center text-[0.95rem] font-bold text-accent no-underline hover:bg-paper/60"
        >
          Get the weekly email
        </Link>
      )}
    </div>
  );
  const daily = BILLING_LIVE ? (
    <PremiumCard
      badge={`${p.trialDays} days free`}
      lead={`${siteConfig.name} searches for you.`}
      items={premiumItems({
        every: searchLabel ? <>New matches every day for <strong data-follows-copy="">{searchLabel}</strong></> : undefined,
        reminder: `A reminder ${CLOSING_SOON_DAYS} days before each closing date`,
      })}
      cta={{ href: trialHref, source, label: `Try ${p.name} free for ${p.trialDays} days` }}
      footnote={`Card needed for the trial. Then ${monthly.price} a month or ${quarterly.price} per 3 months. Cancel any time in the trial and pay nothing.`}
    />
  ) : (
    <div className={`flex flex-col gap-2 rounded-[14px] border-[3px] border-highlight bg-paper p-4 ${onBand ? "" : "sm:p-5"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-lg text-ink">{p.name}</strong>
        <span className="rounded-md bg-[#ffe680] px-2 py-0.5 text-xs font-bold text-ink">Coming soon</span>
      </div>
      <p className="text-[0.95rem] leading-snug text-ink">{siteConfig.name} searches for you.</p>
      <ul className="space-y-1.5 text-sm leading-snug text-tint-ink">
        {[
          item("Every day", "when"),
          item(`A reminder ${CLOSING_SOON_DAYS} days before each closing date`, "reminders"),
          item("AI matching to your CV", "cv"),
        ]}
      </ul>
      <p className="text-xs leading-snug text-slate">{`${p.trialDays}-day free trial at launch, then ${p.priceSummary}.`}</p>
      <TrackedLink
        href={trialHref}
        event="premium_cta_click"
        source={source}
        className="mt-auto flex min-h-11 items-center justify-center rounded-[10px] bg-highlight px-4 py-2.5 text-center text-[0.95rem] font-bold text-ink no-underline shadow-[inset_0_-2px_0_rgb(11_31_58/0.16)] hover:brightness-95"
      >
        {EARLY_ACCESS_BUTTON}
      </TrackedLink>
    </div>
  );
  return (
    <div>
      {/* Phones: the free option is a screen further down, so say at once that it exists. */}
      <p className={`mb-3 text-sm sm:hidden ${onBand ? "text-white/90" : "text-slate"}`}>
        Prefer free?{" "}
        <a href={weeklyForm ? "#alert-signup" : weeklyHref} className={`font-semibold underline underline-offset-2 ${onBand ? "text-white" : "text-accent"}`}>Get the weekly email, no card needed</a>
      </p>
      {/* Side by side: the free weekly email on the left, daily alerts on the right. Phones keep daily first. */}
      <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
        <div className="max-sm:order-2">{weekly}</div>
        <div className="max-sm:order-1">{daily}</div>
      </div>
    </div>
  );
}
