import Link from "next/link";
import { BILLING_LIVE } from "@/lib/billing/live";
import { MAX_SAVED_SEARCHES } from "@/lib/saved-search-limit";
import { siteConfig } from "@/lib/site";
import { TrackedLink } from "./tracking";

/**
 * The two plans as cards, the same way everywhere they are offered side by side: the home page, /alerts, the jobs
 * page's alert panel and /pricing. Both list the same features in the same order, a few words each, with a tick or
 * (Free) a dash, and each feature stands on the same line in both cards, so the difference is seen at a glance.
 * Longer explanations are in /pricing's questions. What a line says stays true: every one is something the plan does
 * (src/lib/digest.ts, src/lib/matching, premium-member.tsx).
 */
export type PlanFeature = { key: string; free: string | null; premium: string };

const MANY_SEARCHES = `Up to ${MAX_SAVED_SEARCHES} saved searches`;

export function planFeatures(): PlanFeature[] {
  return [
    // Premium members choose daily or weekly on their account page (FrequencyForm).
    { key: "alerts", free: "Weekly job alerts", premium: "Daily or weekly job alerts" },
    { key: "search", free: "All vacancies and filters", premium: "All vacancies and filters" },
    { key: "searches", free: MANY_SEARCHES, premium: MANY_SEARCHES },
    // The free check exists once Premium can be bought (FREE_CHECK.enabled).
    { key: "cv", free: BILLING_LIVE ? "One-time AI match to your CV" : null, premium: "AI matches new jobs to your CV" },
    { key: "reminders", free: null, premium: "Reminders before saved jobs close" },
    { key: "noads", free: null, premium: "Ad-free" },
  ];
}

const Tick = ({ className }: { className: string }) => (
  <svg viewBox="0 0 16 16" className={`mt-1 h-4 w-4 shrink-0 ${className}`} aria-hidden="true">
    <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Dash = () => (
  <svg viewBox="0 0 16 16" className="mt-1 h-4 w-4 shrink-0 text-[#93a0b2]" aria-hidden="true">
    <path d="M4 8h8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/** Every card spans the same rows of the grid around it: name, price, one row per feature (6), button, small print. */
export const PLAN_GRID = "grid gap-3 md:grid-cols-2 md:gap-y-0";

/**
 * One plan. Put two in a `PLAN_GRID` element: from `md` up the cards share its rows (subgrid), so names, prices,
 * features and buttons line up across them. `actionFirst` (/pricing): the button right under the price.
 */
export function PlanCard({ plan, title, badge, price, action, note, actionFirst = false, large = false, headingId, headingLevel = 3, className = "", id, ...data }: {
  plan: "free" | "premium";
  title?: string;
  /** The small tag beside the name ("14 days free"). */
  badge?: React.ReactNode;
  /** In place of the plain price (the pricing page's plan tiles). */
  price?: React.ReactNode;
  action: React.ReactNode;
  /** Small print under the button. */
  note?: React.ReactNode;
  actionFirst?: boolean;
  large?: boolean;
  headingId?: string;
  /** 3 where the card sits under a section's own h2 (everywhere but /pricing). */
  headingLevel?: 2 | 3;
  className?: string;
  id?: string;
  /** Who sees the card, e.g. "data-premium-promo" (premium-member.tsx). */
  [data: `data-${string}`]: string | undefined;
}) {
  const p = siteConfig.premium;
  const dark = plan === "premium";
  const H = `h${headingLevel}` as "h2" | "h3";
  const soft = dark ? "text-[#c9d7f5]" : "text-slate";
  const [monthly, quarterly] = p.plans;
  const priceBlock = price ?? (
    <p className="mt-2">
      <span className="font-display text-[2rem] font-bold leading-none">{dark ? monthly.price : "$0"}</span>
      {dark ? <span className={soft}> a month</span> : null}
      <span className={`mt-1 block text-sm ${soft}`}>{dark ? `or ${quarterly.price} for 3 months` : "No card needed"}</span>
    </p>
  );
  const actionBlock = (
    <>
      <div className={`relative ${actionFirst ? "mt-5" : "mt-5 self-end"}`}>{action}</div>
      <div className={`relative mt-2.5 text-xs leading-snug ${soft}`}>{note}</div>
    </>
  );
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      {...data}
      className={`relative grid content-start grid-cols-[minmax(0,1fr)] scroll-mt-24 overflow-hidden rounded-2xl md:row-span-10 md:grid-rows-subgrid ${large ? "p-6 sm:p-7" : "p-4 sm:p-5"} ${dark ? "on-dark bg-[#0A2566] text-white shadow-[0_10px_30px_rgba(10,37,102,0.28)]" : "on-light border border-rule bg-paper text-ink"} ${className}`}
    >
      {/* Premium: a soft light in the corner, so the card reads as the richer option. */}
      {dark ? <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full bg-[#1D5BFF] opacity-40 blur-3xl" /> : null}
      <div className="relative flex flex-wrap items-center justify-between gap-2">
        <H id={headingId} className="font-display text-2xl font-semibold leading-[1.2] sm:text-[1.75rem]">{title ?? (dark ? p.name : "Free plan")}</H>
        {badge}
      </div>
      <div className="relative grid">{priceBlock}</div>
      {actionFirst ? actionBlock : null}
      <ul className={`relative mt-4 grid grid-cols-[minmax(0,1fr)] border-t pt-3 md:row-span-6 md:grid-rows-subgrid ${dark ? "border-white/15" : "border-rule"} ${large ? "text-base" : "text-[0.95rem]"}`}>
        {planFeatures().map((f) => {
          const text = f[plan];
          return (
            <li key={f.key} className={`flex gap-2.5 py-1 leading-6 ${text ? "" : "text-slate"}`}>
              {text ? <Tick className={dark ? "text-gold" : "text-remote"} /> : <Dash />}
              {/* Not in the plan: named all the same, so both lists read line by line. */}
              <span>{text ? null : <span className="sr-only">Not included: </span>}{text ?? f.premium}</span>
            </li>
          );
        })}
      </ul>
      {actionFirst ? null : actionBlock}
    </section>
  );
}

/** For a card members see too: the trial offer for everyone else, "Manage…" for them, and what the badge says to each. */
export function MemberBadge({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PremiumBadge data-premium-promo="">{children}</PremiumBadge>
      <span data-premium-only="" className="rounded-full bg-[#d8f5e3] px-2.5 py-0.5 text-xs font-bold text-[#0f5132]">Your current plan</span>
    </>
  );
}
export function MemberAction({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div data-premium-promo="">{children}</div>
      <Link data-premium-only="" href="/account" className="btn w-full bg-white text-ink hover:bg-[#e8eefc]">Manage your alerts and plan</Link>
    </>
  );
}
/** Small print members don't need. (The empty span keeps its row in the card: a wrapper holding only a promotion is dropped, globals.css.) */
export const MemberNote = ({ children }: { children: React.ReactNode }) => <><div data-premium-promo="">{children}</div><span aria-hidden="true" /></>;

/** The gold tag on the Premium card. */
export const PremiumBadge = ({ children, ...data }: { children: React.ReactNode; [data: `data-${string}`]: string | undefined }) => (
  <span {...data} className="rounded-full bg-gold px-2.5 py-0.5 text-xs font-bold text-ink">{children}</span>
);

/**
 * Between the search results (first page, once): the same search, every morning, with Premium.
 * Hidden in a member's browser (data-premium-promo, see premium-member.tsx).
 */
export function PremiumResultsCard({ search }: { search: string }) {
  const p = siteConfig.premium;
  return (
    <aside data-premium-promo="" aria-label={`${p.name}: daily alerts`} className="relative flex flex-wrap items-center gap-x-5 gap-y-3 overflow-hidden rounded-xl bg-[#0A2566] px-4 py-4 text-white sm:px-5">
      <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-[#1D5BFF] opacity-40 blur-3xl" />
      <div className="relative min-w-0 flex-[999_1_18rem]">
        <p className="font-display text-[1.05rem] font-bold">Get these vacancies every morning</p>
        <p className="mt-0.5 text-sm text-[#c9d7f5]">
          {p.name}: new matches for this search every day, deadline reminders for the vacancies you save, and AI matching to your CV.
        </p>
      </div>
      <TrackedLink
        href={`/pricing/trial?search=${encodeURIComponent(search)}`}
        event="premium_cta_click"
        source="results-card"
        className="btn btn-gold relative flex-[1_0_auto] whitespace-nowrap"
      >
        Try {p.name} free for {p.trialDays} days
      </TrackedLink>
    </aside>
  );
}
