import Link from "next/link";
import { HomeLink } from "./home-link";
import { ORG_TYPES } from "@/config/regions";
import { EMPLOYER_TYPE_PAGES } from "@/lib/employer-types";
import { employerTypeCounts } from "@/lib/jobs";
import { siteConfig } from "@/lib/site";
import { BrandMark } from "./brand-mark";
import { SavedCount } from "./job-tools";
import { NavLink } from "./nav-link";
import { AlertsButton, FindJobsMenu, MobileMenu, type NavItem } from "./site-nav";

/** The header's one yellow button. It opens /alerts, where the visitor picks the free weekly email or daily alerts. */
const ALERTS_LABEL = "Get job alerts";

/** Header links after "Find jobs" (which has its own menu of employer types). */
const NAV = [
  { href: "/remote-jobs", label: "Remote jobs" },
  { href: "/organizations", label: "Organizations" },
  { href: "/resources", label: "Resources" },
  { href: "/pricing", label: "Pricing" },
];

/**
 * The employer types shown when the counts can't be checked: while the site is being built (static
 * pages are built without the database; they are rendered again within the hour, see `revalidate`
 * on those pages) or when the count can't be read. Only the broad types that always have vacancies
 * here: never EU institutions or development banks, which can have none.
 */
export const UNCHECKED_EMPLOYER_NAV = EMPLOYER_TYPE_PAGES.filter((p) => p.orgtype === "un" || p.orgtype === "ngo" || p.orgtype === "io").map((p) => ({ href: p.path, label: p.label }));

/**
 * The employer-type pages that have open vacancies, for the menus and the footer (a page with none
 * stays reachable from /organizations and its own address); UNCHECKED_EMPLOYER_NAV when the counts
 * can't be read.
 */
export async function employerNav(): Promise<NavItem[]> {
  if (process.env.NEXT_PHASE === "phase-production-build") return UNCHECKED_EMPLOYER_NAV;
  const counts = await employerTypeCounts().catch(() => null);
  if (!counts) return UNCHECKED_EMPLOYER_NAV;
  return EMPLOYER_TYPE_PAGES.filter((p) => (counts.get(ORG_TYPES.find((o) => o.value === p.orgtype)?.type ?? "") ?? 0) > 0).map((p) => ({ href: p.path, label: p.label }));
}

export async function SiteHeader() {
  const employers = await employerNav();
  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-paper/95 backdrop-blur supports-[backdrop-filter]:bg-paper/85">
      <div className="mx-auto flex h-[72px] max-w-[78rem] items-center justify-between gap-3 px-4 sm:px-6 md:gap-6">
        <HomeLink className="group flex items-center gap-2 text-ink no-underline min-[390px]:gap-3" ariaLabel={`${siteConfig.name} home`}>
          <BrandMark className="h-9 w-9 shrink-0 sm:h-10 sm:w-10" />
          {/* One line always; a little smaller on phones under 390px wide, so the alerts button and Menu still fit beside it. */}
          <span className="whitespace-nowrap font-display text-[1.12rem] font-semibold leading-none tracking-[-0.015em] min-[390px]:text-[1.3rem]">{siteConfig.name}</span>
        </HomeLink>

        <nav aria-label="Main" className="hidden items-center gap-4 whitespace-nowrap md:flex lg:gap-6">
          <FindJobsMenu employers={employers} />
          {NAV.map((n) => (
            // Tablet widths: "Remote jobs" and "Resources" give way (both are in the footer and the phone menu), so the
            // header stays on one line and never scrolls sideways.
            <span key={n.href} className={n.href === "/remote-jobs" || n.href === "/resources" ? "max-lg:hidden" : undefined}>
              <NavLink href={n.href}>{n.label}</NavLink>
            </span>
          ))}
          <SavedCount className="-mx-2 px-2" label />
          <span className="h-6 w-px bg-rule max-lg:hidden" aria-hidden="true" />
          {/* Existing subscribers: no password; the sign-in page emails their private account link. */}
          {/* A member's browser (premium-member.tsx) shows the Premium pill instead of these three. */}
          <span data-signed-out-only="" data-premium-promo="" className="max-lg:hidden"><NavLink href="/account/login">Sign in</NavLink></span>
          <span data-signed-in-only="" data-premium-promo="" className="max-lg:hidden"><NavLink href="/account">Your account</NavLink></span>
          {/* The one yellow button in the header: alerts are what a first-time visitor is asked for. */}
          <span data-premium-promo="">
            <AlertsButton className="whitespace-nowrap rounded-lg bg-highlight px-3 py-2 text-[0.95rem] font-semibold text-ink shadow-[inset_0_-2px_0_rgb(0_0_0/0.12)] hover:brightness-95 lg:px-4">
              {ALERTS_LABEL}
            </AlertsButton>
          </span>
          <PremiumPill gradId="pill-gold-wide" />
        </nav>

        <div className="flex items-center gap-1 min-[360px]:gap-1.5 md:hidden">
          {/* Narrow phones: the saved-jobs link is in the menu, so the header never grows wider than the screen. */}
          <span className="max-[419.98px]:hidden"><SavedCount className="px-1.5" /></span>
          {/* Below 375px wide (e.g. 360px Android phones) an envelope with the same name for screen readers, so the header never scrolls sideways. */}
          <span data-premium-promo="">
            <AlertsButton className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-highlight px-2.5 py-2 text-sm font-semibold text-ink hover:brightness-95 min-[375px]:px-3">
              <svg viewBox="0 0 20 20" className="h-5 w-5 min-[375px]:hidden" aria-hidden="true">
                <path d="M3 5.5h14v9H3z M3.5 6l6.5 5 6.5-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
              <span className="max-[374.98px]:sr-only">{ALERTS_LABEL}</span>
            </AlertsButton>
          </span>
          <PremiumPill gradId="pill-gold-phone" />
          <MobileMenu
            main={[{ href: "/jobs", label: "Find jobs" }, ...NAV, { href: "/account/login", label: "Sign in", only: "out" }, { href: "/account", label: "Your account", only: "in" }]}
            employers={employers}
            more={[
              { href: "/locations", label: "Countries" },
              { href: "/categories", label: "Categories" },
              { href: "/saved", label: "Saved jobs" },
            ]}
          />
        </div>
      </div>
    </header>
  );
}

/** In a member's browser, in place of "Get job alerts": shows they have Premium and opens their account. */
/** `gradId`: unique per copy (the header draws one for wide screens and one for phones; a hidden copy's gradient would not paint the other). */
function PremiumPill({ gradId }: { gradId: string }) {
  // Deep navy with a fine gold edge, a gold crown and warm gold lettering: the member's mark, quiet rather than loud.
  return (
    <Link
      href="/account"
      data-premium-only=""
      className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-[linear-gradient(135deg,#0A2566,#16357a)] py-1.5 px-3 text-sm font-semibold tracking-[0.01em] text-[#F4E2B0] no-underline shadow-[inset_0_0_0_1px_rgb(214_178_92/0.75),0_1px_2px_rgb(10_37_102/0.25)] hover:text-white min-[360px]:pl-2.5 min-[360px]:pr-3.5 md:min-h-0 md:text-[0.95rem]"
    >
      <svg viewBox="0 0 20 20" className="h-[18px] w-[18px]" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#F6D77B" />
            <stop offset="1" stopColor="#C9973A" />
          </linearGradient>
        </defs>
        <path d="M3.2 7.2l3.6 2.9L10 4.6l3.2 5.5 3.6-2.9-1.3 7.6H4.5z" fill={`url(#${gradId})`} />
        <rect x="4.5" y="15.4" width="11" height="1.6" rx="0.6" fill={`url(#${gradId})`} />
      </svg>
      {/* Below 360px wide just the crown, like the envelope on "Get job alerts", so the header never scrolls sideways. */}
      <span className="max-[359.98px]:sr-only">{siteConfig.premium.name}</span>
    </Link>
  );
}
