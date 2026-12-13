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
          {/* Signed out: "Sign in". Signed in: the account button (with a crown for Premium members), which replaces it. */}
          <span data-signed-out-only="" className="max-lg:hidden"><NavLink href="/account/login">Sign in</NavLink></span>
          {/* The one yellow button in the header: alerts are what a first-time visitor is asked for. */}
          <span data-premium-promo="">
            <AlertsButton className="whitespace-nowrap rounded-lg bg-highlight px-3 py-2 text-[0.95rem] font-semibold text-ink shadow-[inset_0_-2px_0_rgb(0_0_0/0.12)] hover:brightness-95 lg:px-4">
              {ALERTS_LABEL}
            </AlertsButton>
          </span>
          <AccountButton gradId="acct-gold-wide" labelled />
        </nav>

        <div className="flex items-center gap-1 min-[360px]:gap-1.5 md:hidden">
          {/* Narrow phones: the saved-jobs link is in the menu, so the header never grows wider than the screen. */}
          <span className="max-[419.98px]:hidden"><SavedCount className="px-1.5" /></span>
          {/* Below 375px wide (e.g. 360px Android phones), and below 420px once signed in (the account button needs the room), an envelope with the same name for screen readers, so the header never scrolls sideways. */}
          <span data-premium-promo="">
            <AlertsButton className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-highlight px-2.5 py-2 text-sm font-semibold text-ink hover:brightness-95 min-[375px]:px-3">
              <svg data-alerts-icon="" viewBox="0 0 20 20" className="h-5 w-5 min-[375px]:hidden" aria-hidden="true">
                <path d="M3 5.5h14v9H3z M3.5 6l6.5 5 6.5-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
              <span data-alerts-label="" className="max-[374.98px]:sr-only">{ALERTS_LABEL}</span>
            </AlertsButton>
          </span>
          <AccountButton gradId="acct-gold-phone" />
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

/**
 * Signed in: one round account button (a person in a navy circle, "Account" beside it on wide screens), opening
 * the account page. A Premium member's has a thin gold ring and a small gold crown, says "Premium member" on hover,
 * and screen readers hear it too. Only an icon, not the person's name: pages are cached and shared, so a name
 * would have to be kept in the browser for scripts to read. `gradId`: unique per copy (wide screens and phones).
 */
function AccountButton({ gradId, labelled = false }: { gradId: string; labelled?: boolean }) {
  return (
    <Link
      href="/account"
      data-signed-in-only=""
      className="group relative inline-flex min-h-11 items-center gap-2 rounded-full text-[0.95rem] font-medium text-ink no-underline hover:text-accent md:min-h-0"
    >
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0A2566] text-white">
        <svg viewBox="0 0 20 20" className="h-[18px] w-[18px]" aria-hidden="true">
          <circle cx="10" cy="7" r="3.2" fill="currentColor" />
          <path d="M3.8 16.6c.7-3.2 3.2-5 6.2-5s5.5 1.8 6.2 5" fill="currentColor" />
        </svg>
        {/* Premium: a gold ring round the circle and a crown on its shoulder. */}
        <span data-premium-only="" aria-hidden="true" className="absolute -inset-[2.5px] rounded-full ring-[1.5px] ring-[#C9973A]" />
        <svg data-premium-only="" viewBox="0 0 20 20" className="absolute -right-2.5 -top-2.5 h-5 w-5 drop-shadow-[0_1px_1px_rgb(10_37_102/0.35)]" aria-hidden="true">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#F6D77B" />
              <stop offset="1" stopColor="#C9973A" />
            </linearGradient>
          </defs>
          <path d="M3.2 7.2l3.6 2.9L10 4.6l3.2 5.5 3.6-2.9-1.3 7.6H4.5z" fill={`url(#${gradId})`} stroke="#fff" strokeWidth="1" strokeLinejoin="round" />
        </svg>
      </span>
      {labelled ? <span className="max-lg:sr-only">Account</span> : <span className="sr-only">Your account</span>}
      <span data-premium-only="" className="sr-only"> (Premium member)</span>
      {/* The hover note for members, below the button. */}
      <span
        data-premium-only=""
        aria-hidden="true"
        className="pointer-events-none absolute right-0 top-full z-50 mt-2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs font-medium text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        Premium member
      </span>
    </Link>
  );
}
