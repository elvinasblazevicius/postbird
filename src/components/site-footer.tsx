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
    {/* A small flag plaza on the footer's top edge, on every page: real flags of countries with large duty stations,
        on thin poles of equal height. Flat like every other flag on the site (no gloss, no shadow, no ball tops), and
        starting at the footer's left edge, in line with its columns. Decorative, so hidden from screen readers. */}
    <div aria-hidden="true" className="wrap mt-16 flex items-end gap-x-[18px] sm:gap-x-7">
      {BAND.map((code, i) => (
        <div key={code} className={`relative h-[34px] w-[18px] sm:h-[44px] sm:w-[22px] ${i >= 8 ? "max-[419.98px]:hidden" : ""}`}>
          <span className="absolute inset-y-0 left-0 w-[1.5px] bg-[#8b98ad]" />
          {/* All 12 flags are one image (public/flag-band.svg, scripts/build-flag-band.py): one request, each showing its part. */}
          <span
            className="absolute left-[1.5px] top-[1px] block h-[12px] w-[16px] rounded-[1px] bg-no-repeat shadow-[0_0_0_1px_rgba(11,31,58,0.12)] sm:h-[15px] sm:w-[20px]"
            style={{ backgroundImage: "url(/flag-band.svg?v=2)", backgroundSize: `${BAND.length * 100}% 100%`, backgroundPosition: `${(i / (BAND.length - 1)) * 100}% 0` }}
          />
        </div>
      ))}
    </div>
    <footer className="border-t border-rule bg-mist">
      {/* The site's note and operator, then four columns of links of similar length (two by two on phones). */}
      <div className="wrap grid gap-x-8 gap-y-10 py-12 lg:grid-cols-[1.35fr_2.65fr]">
        <div>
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
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 text-sm sm:grid-cols-4 [&_a]:inline-block [&_a]:py-0.5 max-sm:[&_a]:py-3 max-sm:[&_ul]:mt-0 max-sm:[&_ul]:space-y-0 [&_h2]:font-sans [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:text-ink [&_ul]:mt-3 [&_ul]:space-y-1.5 [&_ul]:text-slate">
          <nav aria-label="Jobs">
            <h2>Jobs</h2>
            <ul>
              <li><Link prefetch={false} href="/jobs" className="hover:text-ink">All jobs</Link></li>
              {employers.map((e) => (
                <li key={e.href}><Link prefetch={false} href={e.href} className="hover:text-ink">{e.label}</Link></li>
              ))}
              <li><Link prefetch={false} href="/remote-jobs" className="hover:text-ink">Remote and home-based jobs</Link></li>
              <li><Link prefetch={false} href="/internships" className="hover:text-ink">Internships</Link></li>
              <li><Link prefetch={false} href="/consultancies" className="hover:text-ink">Consultancies</Link></li>
              <li><Link prefetch={false} href="/volunteer-roles" className="hover:text-ink">Volunteer roles</Link></li>
              <li><Link prefetch={false} href="/traineeships-and-fellowships" className="hover:text-ink">Traineeships and fellowships</Link></li>
              <li><Link prefetch={false} href="/organizations" className="hover:text-ink">Organizations</Link></li>
              <li><Link prefetch={false} href="/locations" className="hover:text-ink">Countries and cities</Link></li>
              <li><Link prefetch={false} href="/categories" className="hover:text-ink">Categories</Link></li>
            </ul>
          </nav>
          <nav aria-label="Guides">
            <h2>Guides</h2>
            <ul>
              <li><Link prefetch={false} href="/resources" className="hover:text-ink">Resources</Link></li>
              <li><Link prefetch={false} href="/grades" className="hover:text-ink">Grades explained</Link></li>
              <li><Link prefetch={false} href="/guides/how-to-read-a-un-vacancy" className="hover:text-ink">How to read a UN vacancy</Link></li>
              <li><Link prefetch={false} href="/guides/how-to-get-a-un-job" className="hover:text-ink">How to get a UN job</Link></li>
              <li><Link prefetch={false} href="/guides/un-salaries" className="hover:text-ink">UN salary calculator</Link></li>
              <li><Link prefetch={false} href="/guides/un-local-salaries" className="hover:text-ink">Local staff salaries</Link></li>
              <li><Link prefetch={false} href="/guides/un-internships" className="hover:text-ink">Paid UN internships</Link></li>
            </ul>
          </nav>
          <nav aria-label="Alerts and account">
            <h2>Alerts and account</h2>
            <ul>
              <li><Link prefetch={false} href="/jobs?alert=1#search-alert" className="hover:text-ink">Job alerts</Link></li>
              {/* One link to the plans (it was listed twice, as "Free and Premium" and as "Pricing"), named as in the header. */}
              <li><Link prefetch={false} href="/pricing" className="hover:text-ink">Pricing</Link></li>
              <li><Link prefetch={false} href="/saved" className="hover:text-ink">Saved jobs</Link></li>
              <li data-signed-out-only=""><Link prefetch={false} href="/account/login" className="hover:text-ink">Sign in: manage or cancel alerts</Link></li>
              <li data-signed-in-only=""><Link prefetch={false} href="/account" className="hover:text-ink">Your account</Link></li>
            </ul>
          </nav>
          <nav aria-label="About and legal">
            <h2>About and legal</h2>
            <ul>
              <li><Link prefetch={false} href="/about" className="hover:text-ink">How it works</Link></li>
              <li><Link prefetch={false} href="/sources" className="hover:text-ink">Sources and coverage</Link></li>
              <li><Link prefetch={false} href="/help" className="hover:text-ink">Help</Link></li>
              <li><Link prefetch={false} href="/contact" className="hover:text-ink">Contact</Link></li>
              <li><Link prefetch={false} href="/feedback" className="hover:text-ink">Suggest a feature</Link></li>
              <li><Link prefetch={false} href="/share" className="hover:text-ink">Share your experience</Link></li>
              <li><Link prefetch={false} href="/privacy" className="hover:text-ink">Privacy</Link></li>
              <li><Link prefetch={false} href="/terms" className="hover:text-ink">Terms</Link></li>
              <li><Link prefetch={false} href="/refunds" className="hover:text-ink">Refunds</Link></li>
              <li><CookieSettingsLink className="py-0.5 text-left hover:text-ink max-sm:py-3" /></li>
            </ul>
          </nav>
        </div>
      </div>
      <div className="border-t border-rule">
        {/* Phones: room under the line for the feedback button, which shows at the end of the page (feedback-button.tsx). */}
        <p className="wrap py-5 text-xs text-slate max-lg:pb-16 max-lg:pr-16">
          {/* The disclaimer above already says where applications are made; this line doesn't repeat it. */}
          © {year} {siteConfig.operator.name}. Vacancy details belong to the organizations that publish them.
        </p>
      </div>
    </footer>
    </>
  );
}
