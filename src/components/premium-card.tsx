import Link from "next/link";
import { siteConfig } from "@/lib/site";
import { TrackedLink } from "./tracking";

/**
 * The Premium plan, drawn the same way everywhere it is offered (the search page's alert panel, the
 * alert choice on the home and alerts pages, the pricing page): a deep navy card, the logo's colour,
 * with icons and a button in the one gold (--gold, the logo's), next to a plain white free option. What it says stays true:
 * every line is something Premium does (src/lib/digest.ts runAlerts, src/lib/matching).
 */
export type PremiumItem = { icon: "bell" | "clock" | "cv" | "plus" | "noads"; text: React.ReactNode; note?: string };

export function premiumItems(opts: { every?: React.ReactNode; reminder?: string; cv?: string; noAds?: string } = {}): PremiumItem[] {
  // What no free email does comes first: which vacancies fit your CV, and what is missing.
  return [
    { icon: "cv", text: opts.cv ?? "See which vacancies fit your CV: AI checks their requirements against your CV and shows what you meet and what's missing" },
    { icon: "bell", text: opts.every ?? "New matches every day, so you can apply early" },
    { icon: "clock", text: opts.reminder ?? "A reminder 3 days before a vacancy you saved closes" },
    // Members' browsers hide everything marked data-premium-promo: partner offers, the EPSO book, our own promotions.
    { icon: "noads", text: opts.noAds ?? "No ads while you're signed in: partner offers and book promotions are hidden" },
  ];
}

export function PremiumIcon({ name }: { name: PremiumItem["icon"] }) {
  const paths: Record<PremiumItem["icon"], React.ReactNode> = {
    bell: <path d="M5 12.5h10l-1.3-1.8V8a3.7 3.7 0 0 0-7.4 0v2.7L5 12.5zM8.5 14.5a1.6 1.6 0 0 0 3 0" />,
    clock: <><circle cx="10" cy="10" r="6.2" /><path d="M10 6.6V10l2.3 1.6" /></>,
    cv: <><path d="M6 3.5h5.5L14.5 6.5v10H6z" /><path d="M8.3 10h4M8.3 12.6h4M11.5 3.5v3h3" /></>,
    plus: <><circle cx="10" cy="10" r="6.2" /><path d="M10 7.2v5.6M7.2 10h5.6" /></>,
    noads: <><circle cx="10" cy="10" r="6.2" /><path d="M5.6 5.6l8.8 8.8" /></>,
  };
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-gold" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

export function PremiumCard({ title, badge, lead, items = premiumItems(), extra, children, cta, ctaLink, footnote, trust, size = "md", className = "", headingId, headingLevel = 2, promo = false, price = false, memberView = false, pricesFirst = false }: {
  /** In place of the plain trial link: one that carries the plan chosen on the card (the pricing page's PlanTrialLink). */
  ctaLink?: React.ReactNode;
  /** 3 where the card sits under a section's own h2 (the alert choice on the home and alerts pages, the search alert panel). */
  headingLevel?: 2 | 3;
  /** The price list and the button right under the name, then what you get (the pricing page: price and button on the first screen). */
  pricesFirst?: boolean;
  /** A short reassurance under the button ("Secure checkout by Stripe · Cancel any time"). */
  trust?: React.ReactNode;
  /** The price in large type above the button (the pricing page shows its own price list instead). */
  price?: boolean;
  /** A promotion members don't need (hidden in their browser, see premium-member.tsx). */
  promo?: boolean;
  /** In a member's browser: "Your current plan" in place of the badge, and a link to their account in place of the trial button. */
  memberView?: boolean;
  title?: string;
  /** The gold tag beside the name ("14 days free"). */
  badge?: string | null;
  lead?: React.ReactNode;
  items?: PremiumItem[];
  /** Under the list, before the button (the prices on the pricing page). */
  extra?: React.ReactNode;
  children?: React.ReactNode;
  cta: { href: string; source: string; label: string };
  footnote?: React.ReactNode;
  size?: "md" | "lg";
  className?: string;
  headingId?: string;
}) {
  const lg = size === "lg";
  const memberLink = memberView ? (
    <div data-premium-only="" className={`relative ${pricesFirst ? "mt-5" : "mt-auto pt-5"}`}>
      <Link href="/account" className="btn w-full bg-white text-ink hover:bg-[#e8eefc]">
        Manage your alerts and plan
      </Link>
    </div>
  ) : null;
  const button = (space: string) => (
    <div data-premium-promo={memberView ? "" : undefined} className={`@container relative ${space}`}>
      {ctaLink ?? (
        <TrackedLink href={cta.href} event="premium_cta_click" source={cta.source} className="btn btn-gold w-full">
          {cta.label}
        </TrackedLink>
      )}
      {/* Plain centred text, so a narrow card wraps it between its parts instead of cutting it off. */}
      {trust ? <p className="mt-2.5 text-center text-xs font-medium leading-relaxed text-white">{trust}</p> : null}
      {footnote ? <p className="mt-2 text-xs leading-snug text-[#c9d7f5]">{footnote}</p> : null}
    </div>
  );
  return (
    <section aria-labelledby={headingId} data-premium-promo={promo ? "" : undefined} className={`on-dark relative flex flex-col overflow-hidden rounded-2xl bg-[#0A2566] text-white shadow-[0_10px_30px_rgba(10,37,102,0.28)] ${lg ? "p-6 sm:p-7" : "p-4 sm:p-5"} ${className}`}>
      {/* A soft light in the corner, so the card reads as the richer option. */}
      <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full bg-[#1D5BFF] opacity-40 blur-3xl" />
      <div className="relative flex flex-wrap items-center justify-between gap-2">
        {headingLevel === 3 ? (
          // The size and weight of an h2 (the card's look doesn't change), in its place in the page's outline.
          <h3 id={headingId} className="text-2xl font-semibold leading-[1.2] sm:text-[1.75rem]">{title ?? siteConfig.premium.name}</h3>
        ) : (
          <h2 id={headingId}>{title ?? siteConfig.premium.name}</h2>
        )}
        {badge ? <span data-premium-promo={memberView ? "" : undefined} className="rounded-full bg-gold px-2.5 py-0.5 text-xs font-bold text-ink">{badge}</span> : null}
        {memberView ? <span data-premium-only="" className="rounded-full bg-[#d8f5e3] px-2.5 py-0.5 text-xs font-bold text-[#0f5132]">Your current plan</span> : null}
      </div>
      {lead ? <p className="relative mt-1 text-[0.95rem] text-[#c9d7f5]">{lead}</p> : null}
      {pricesFirst ? (
        <>
          {extra ? <div className="relative">{extra}</div> : null}
          {memberLink}
          {button("mt-5")}
          <h3 className="relative mt-7 border-t border-white/15 pt-5 text-base font-semibold text-white">What you get</h3>
        </>
      ) : null}
      <ul className={`relative mt-3 ${lg ? "space-y-3.5 text-base" : "space-y-2.5 text-[0.95rem]"}`}>
        {items.map((it, i) => (
          <li key={i} className="flex gap-2.5">
            <PremiumIcon name={it.icon} />
            <span>
              {it.text}
              {it.note ? <span className="mt-0.5 block text-xs leading-snug text-[#c9d7f5]">{it.note}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {children}
      {!pricesFirst && extra ? <div className="relative">{extra}</div> : null}
      {price ? (
        <p className="relative mt-5 border-t border-white/15 pt-4">
          <span className="font-display text-[2rem] font-bold leading-none">{siteConfig.premium.plans[0].price}</span>
          <span className="text-[#c9d7f5]"> a month</span>
          <span className="mt-1 block text-sm text-[#c9d7f5]">
            or {siteConfig.premium.plans[1].price} for 3 months ({siteConfig.premium.plans[1].perMonth} a month), after {siteConfig.premium.trialDays} days free
          </span>
        </p>
      ) : null}
      {pricesFirst ? null : (
        <>
          {memberLink}
          {button("mt-auto pt-5")}
        </>
      )}
    </section>
  );
}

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
