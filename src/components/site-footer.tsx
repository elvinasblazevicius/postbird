import Link from "next/link";
import { HomeLink } from "./home-link";
import { siteConfig } from "@/lib/site";
import { CookieSettingsLink } from "./ads";
import { BrandMark } from "./brand-mark";
import { employerNav } from "./site-header";

/** The footer band's flags: countries with large duty stations, spread across regions. */
const BAND = ["ke", "ch", "us", "et", "th", "br", "jo", "sn", "in", "at", "co", "ph"]; // keep in step with scripts/build-flag-band.py
export async function SiteFooter() {
  const year = new Date().getFullYear();
  const employers = await employerNav();
  return (
    <>
    {/* A flag plaza on the footer's top edge, on every page: real flags of countries with large duty stations,
        on thin metal poles of equal height with small gold finials. Decorative, so hidden from screen readers. */}
    <div aria-hidden="true" className="mx-auto mt-24 flex w-full max-w-[56rem] items-end justify-between px-6 sm:px-10">
      {BAND.map((code, i) => (
        <div key={code} className={`relative h-[58px] w-[30px] sm:h-[74px] sm:w-[38px] ${i >= 8 ? "max-sm:hidden" : ""}`}>
          <span className="absolute -top-[3px] left-[-1.5px] h-[5px] w-[5px] rounded-full bg-[#c9a44c]" />
          <span className="absolute inset-y-0 left-0 w-[2px] bg-gradient-to-r from-[#d5dbe4] to-[#7f8ba0]" />
          {/* All 12 flags are one image (public/flag-band.svg, scripts/build-flag-band.py): one request, each showing its part. */}
          <span
            className="absolute left-[2px] top-[2px] block h-[20px] w-[28px] overflow-hidden rounded-[1px] bg-no-repeat shadow-[0_1px_2px_rgba(11,31,58,0.18)] sm:h-[24px] sm:w-[34px]"
            style={{ backgroundImage: "url(/flag-band.svg?v=2)", backgroundSize: `${BAND.length * 100}% 100%`, backgroundPosition: `${(i / (BAND.length - 1)) * 100}% 0` }}
          >
            {/* A soft fold of light and shade, so the flag reads as cloth rather than a sticker. */}
            <span className="absolute inset-0 bg-[linear-gradient(100deg,rgba(255,255,255,0.22)_0%,transparent_28%,rgba(11,31,58,0.10)_55%,transparent_78%,rgba(255,255,255,0.12)_100%)]" />
          </span>
        </div>
      ))}
    </div>
    <footer className="border-t border-rule bg-mist">
      <div className="mx-auto grid max-w-[78rem] gap-10 px-4 py-12 sm:px-6 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="sm:col-span-2 lg:col-span-1">
          <HomeLink className="flex items-center gap-2.5 text-ink no-underline">
            <BrandMark className="h-6 w-6" />
            <span className="font-display text-lg font-semibold">{siteConfig.name}</span>
          </HomeLink>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-slate">{siteConfig.disclaimer}</p>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-slate">
            {siteConfig.name} is run by {siteConfig.operator.name}, {siteConfig.operator.address}.
            {siteConfig.contactEmail ? (
              <> Contact: <a href={`mailto:${siteConfig.contactEmail}`} className="text-accent underline">{siteConfig.contactEmail}</a></>
            ) : null}
          </p>
        </div>
        <nav aria-label="Browse" className="text-sm">
          <h2 className="font-sans text-sm font-semibold text-ink">Browse</h2>
          <ul className="mt-3 space-y-2 text-slate">
            <li><Link href="/jobs" className="hover:text-ink">All jobs</Link></li>
            <li><Link href="/organizations" className="hover:text-ink">Organizations</Link></li>
            <li><Link href="/categories" className="hover:text-ink">Categories</Link></li>
            <li><Link href="/locations" className="hover:text-ink">Countries</Link></li>
            <li><Link href="/remote-jobs" className="hover:text-ink">Remote and home-based jobs</Link></li>
            <li><Link href="/saved" className="hover:text-ink">Saved jobs</Link></li>
          </ul>
        </nav>
        <nav aria-label="Browse by employer" className="text-sm">
          <h2 className="font-sans text-sm font-semibold text-ink">Browse by employer</h2>
          <ul className="mt-3 space-y-2 text-slate">
            {employers.map((e) => (
              <li key={e.href}><Link href={e.href} className="hover:text-ink">{e.label}</Link></li>
            ))}
          </ul>
        </nav>
        <nav aria-label="About" className="text-sm">
          <h2 className="font-sans text-sm font-semibold text-ink">About</h2>
          <ul className="mt-3 space-y-2 text-slate">
            <li><Link href="/about" className="hover:text-ink">How it works</Link></li>
            <li><Link href="/help" className="hover:text-ink">Help</Link></li>
            <li><Link href="/resources" className="hover:text-ink">Resources</Link></li>
            <li><Link href="/grades" className="hover:text-ink">Grades explained</Link></li>
            <li><Link href="/guides/how-to-read-a-un-vacancy" className="hover:text-ink">How to read a UN vacancy</Link></li>
            <li><Link href="/guides/how-to-get-a-un-job" className="hover:text-ink">How to get a UN job</Link></li>
            <li><Link href="/guides/un-salaries" className="hover:text-ink">UN salary calculator</Link></li>
            <li><Link href="/guides/un-local-salaries" className="hover:text-ink">Local staff salaries</Link></li>
            <li><Link href="/guides/un-internships" className="hover:text-ink">Paid UN internships</Link></li>
            <li><Link href="/jobs?alert=1#search-alert" className="hover:text-ink">Job alerts</Link></li>
            {siteConfig.freeWeeklyEmail ? <li><Link href="/pricing" className="hover:text-ink">Free and Premium</Link></li> : null}
            <li><Link href="/pricing" className="hover:text-ink">Pricing</Link></li>
            <li><Link href="/privacy" className="hover:text-ink">Privacy</Link></li>
            <li><Link href="/terms" className="hover:text-ink">Terms</Link></li>
            <li><Link href="/refunds" className="hover:text-ink">Refunds</Link></li>
            <li data-signed-out-only=""><Link href="/account/login" className="hover:text-ink">Sign in: manage or cancel alerts</Link></li>
            <li data-signed-in-only=""><Link href="/account" className="hover:text-ink">Your account</Link></li>
            <li><Link href="/feedback" className="hover:text-ink">Suggest a feature</Link></li>
            <li><Link href="/share" className="hover:text-ink">Share your experience</Link></li>
            <li><Link href="/contact" className="hover:text-ink">Contact</Link></li>
            <li><CookieSettingsLink className="text-left hover:text-ink" /></li>
          </ul>
        </nav>
      </div>
      <div className="border-t border-rule">
        <p className="mx-auto max-w-[78rem] px-4 py-5 text-xs text-slate sm:px-6">
          {/* The disclaimer above already says where applications are made; this line doesn't repeat it. */}
          © {year} {siteConfig.operator.name}. Vacancy details belong to the organizations that publish them.
        </p>
      </div>
    </footer>
    </>
  );
}
