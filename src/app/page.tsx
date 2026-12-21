import { Testimonials } from "@/components/testimonials";
import { EpsoBook } from "@/components/epso-book";
import type { Metadata } from "next";
import Link from "next/link";
import { AlertSignup } from "@/components/alert-signup";
import { AlertsChoice } from "@/components/alerts-choice";
import { JobList } from "@/components/job-card";
import { Flag } from "@/components/flag";
import { HeroFlags } from "@/components/hero-flags";
import { compactCountryName, HeroCountries, HeroFlagRibbon } from "@/components/hero-countries";
import { HeroSearch } from "@/components/search-forms";
import { UNSORTED_LABEL, unsortedCount, WEEK_IN_REVIEW_MIN, WeekInReviewStrip } from "@/components/week-in-review";
import { jobsUrl, type WeekInReview } from "@/lib/jobs";
import { closingSoonJobs, categoryFacets, countryFacets, experienceFacets, gradeFacets, jobTypeFacets, languageFacets, latestJobs, organizationFacets, orgTypeFacets, regionFacets, siteStats, weekInReview } from "@/lib/jobs";
import { EMPLOYER_TYPE_PAGES } from "@/lib/employer-types";
import { euListingsOpen, homeCopy } from "@/lib/eu-claim";
import { shareMetadata } from "@/lib/share-metadata";
import { absoluteUrl, formatShortDate, jsonLd, siteConfig } from "@/lib/site";
import { BILLING_LIVE } from "@/lib/billing/live";

export const dynamic = "force-dynamic";

/** The title and description name the EU only while EU institutions have open vacancies here (see src/lib/eu-claim.ts). */
export async function generateMetadata(): Promise<Metadata> {
  const { tagline, description } = homeCopy(await euListingsOpen());
  const title = `${siteConfig.name} — ${tagline}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: "/" },
    ...shareMetadata(title, description),
  };
}

/**
 * Phones only: the week's count and the busiest duty stations in one compact module (on wider
 * screens they are the full "This week in international jobs" strip and the duty-station row).
 * The count shows only from WEEK_IN_REVIEW_MIN new vacancies, like the strip.
 */
function PhoneWeekAndPlaces({ week, countries }: { week: WeekInReview; countries: { slug: string; code: string; name: string; count: number }[] }) {
  const showWeek = week.total >= WEEK_IN_REVIEW_MIN;
  if (!showWeek && !countries.length) return null;
  return (
    <section className="mx-4 mt-8 rounded-xl border border-rule bg-paper p-4 sm:hidden" aria-labelledby="week-phone-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="week-phone-heading" className="h2-sub text-ink">{showWeek ? "This week" : "Duty stations"}</h2>
          {showWeek ? (
            <Link prefetch={false} href={jobsUrl({ posted: "7" })} className="group mt-2 block text-ink">
              <span className="font-display text-[1.75rem] font-semibold leading-none group-hover:text-accent">{week.total.toLocaleString("en-US")}</span>{" "}
              <span className="text-[0.95rem] text-slate group-hover:underline">new vacancies in the past 7 days</span>
            </Link>
          ) : null}
        </div>
        {showWeek ? <span className="shrink-0 rounded-full bg-tint px-2.5 py-1 text-xs font-semibold text-tint-ink">Week to {formatShortDate(new Date())}</span> : null}
      </div>
      {countries.length ? (
        <div className={showWeek ? "mt-4 border-t border-rule pt-3" : "mt-3"}>
          {showWeek ? <h3 className="font-sans text-sm font-medium text-slate">Busiest duty stations</h3> : null}
          <ul className="mt-2 flex flex-wrap gap-2">
            {countries.slice(0, 4).map((c) => (
              <li key={c.slug}>
                <Link prefetch={false} href={`/locations/${c.slug}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rule px-2.5 py-1.5 text-sm font-semibold text-ink hover:border-accent hover:text-accent">
                  <Flag code={c.code} className="shadow-[0_0_0_1px_rgba(14,27,44,0.15)]" />
                  {compactCountryName(c.code, c.name)}
                  <span className="font-normal text-slate">{c.count}</span>
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/locations" className="mt-2 inline-block py-1 text-sm font-medium text-accent underline underline-offset-4">All locations</Link>
        </div>
      ) : null}
    </section>
  );
}

/** What is true of every listing (see the comment above the facts strip below). */

export default async function HomePage() {
  const [latest, orgs, countries, categories, stats, types, regions, grades, langs, exps, orgTypes, closing, week] = await Promise.all([
    latestJobs(8),
    organizationFacets(),
    countryFacets(),
    categoryFacets(),
    siteStats(),
    jobTypeFacets(),
    regionFacets(),
    gradeFacets(),
    languageFacets(),
    experienceFacets(),
    orgTypeFacets(),
    closingSoonJobs(12),
    // The strip is optional: if its query fails, the page shows without it.
    weekInReview().catch(() => ({ total: 0, types: [], orgs: [] })),
  ]);
  const closingFresh = closing.filter((j) => !latest.some((l) => l.id === j.id));
  // The grid has two columns on wide screens: show 4 or 2 so no row is half empty, none below 2.
  const closingSoon = closingFresh.slice(0, closingFresh.length >= 4 ? 4 : closingFresh.length >= 2 ? 2 : 0);

  const showTotal = stats.active >= siteConfig.showVacancyCountFrom;
  // The duty-station row, busiest first as in the hero card. With more than 8 countries, wide screens (where the hero card
  // shows the top 8) get the next 8 instead of the same ones again.
  const stations = [...countries].sort((a, b) => b.count - a.count);
  const hasMoreStations = stations.length > 8;
  // Entry points by employer type (the row under the hero search): the types with open jobs, with their counts
  // (a type with none stays reachable from /organizations).
  const employerTypes = EMPLOYER_TYPE_PAGES.map((t) => ({ ...t, count: orgTypes.find((o) => o.value === t.orgtype)?.count ?? 0 })).filter((t) => t.count > 0);
  // Listings whose employer isn't sorted into a type yet: said beside the types, so they add up to the headline's total.
  const unsorted = unsortedCount(stats.active, employerTypes.map((t) => t.count));
  // The headline names the EU only while EU institutions have open vacancies here.
  const copy = homeCopy((orgTypes.find((o) => o.value === "eu")?.count ?? 0) > 0);

  const websiteLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: siteConfig.name,
    url: absoluteUrl("/"),
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${absoluteUrl("/jobs")}?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(websiteLd) }} />

      {/* Hero: a deep brand-blue field (.hero-blue), the search in a white card, and beside it where the jobs are now. */}
      <section className="hero-blue border-b border-[#0a4fa8] text-white">
        {/* Wide screens: two columns. The headline, the search box and the notes share the left one; in the right one, a
            flag ribbon stands beside the headline and the "Where the jobs are now" card beside the search box (same rows). */}
        <div className="hero-row wrap grid grid-cols-1 pb-7 pt-6 sm:pb-10 sm:pt-11 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] lg:gap-x-14">
          {/* The headline gets the width to fit on two lines on a laptop screen, so the first jobs show sooner. */}
          <div className="min-w-0 lg:col-start-1">
            <HeroFlags className="mb-3 lg:hidden" />
            <h1 className="h1-home max-w-[24ch] text-white">{copy.headline}</h1>
            {/* What the headline doesn't say: how much is here. "Updated every 2 hours" is in the facts strip below. */}
            <p className="measure mt-4 hidden text-lg leading-relaxed text-white sm:block">
              {stats.orgs ? (
                <>
                  {showTotal ? <><strong className="font-semibold">{stats.active.toLocaleString("en-US")}</strong> open vacancies</> : "Open vacancies"} from{" "}
                  <strong className="font-semibold">{stats.orgs.toLocaleString("en-US")}</strong> organizations, in one search.
                </>
              ) : copy.subheadline}
            </p>
          </div>
          <div className="hero-card mt-5 min-w-0 rounded-2xl bg-paper p-3 text-ink shadow-[0_14px_34px_rgba(4,32,84,0.28)] sm:mt-7 sm:p-4 lg:col-start-1 lg:row-start-2">
            <HeroSearch facets={{ orgs, countries, regions, categories, types, grades, langs, exps, orgTypes }} />
          </div>
          {/* Wide screens: a waving flag ribbon beside the headline, and beside the search box the countries with the
              most open vacancies (phones have the flag strip above the headline). */}
          <HeroFlagRibbon className="max-lg:hidden lg:col-start-2 lg:row-start-1" />
          <HeroCountries countries={countries} className="hero-flags mt-7 max-lg:hidden lg:col-start-2 lg:row-start-2" />
          <div className="min-w-0 lg:col-start-1 lg:row-start-3">
            {/* The one thing only the paid plan does, said once under the search. */}
            <p className="mt-4 flex measure items-start gap-2 text-[0.95rem] leading-relaxed text-white">
              <svg viewBox="0 0 20 20" className="mt-0.5 h-[1.125rem] w-[1.125rem] shrink-0 text-[#d4ecff]" aria-hidden="true">
                <circle cx="10" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                <path d="M10 7v3.7l2.4 1.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>
                <strong className="font-semibold">Daily alerts:</strong> new matches every day, a reminder before vacancies you saved close, and AI matching to your CV.{" "}
                <Link href={BILLING_LIVE ? "/pricing/trial" : "/pricing"} className="font-medium text-white underline underline-offset-2">{BILLING_LIVE ? `Start a ${siteConfig.premium.trialDays}-day free trial` : "See how"}</Link>
              </span>
            </p>
            {/* Said once, where a first-time visitor decides whether to trust the site. */}
            <p className="mt-3 flex measure items-start gap-2 text-sm leading-relaxed text-white">
              <svg viewBox="0 0 20 20" className="mt-0.5 h-[1.125rem] w-[1.125rem] shrink-0 text-[#d4ecff]" aria-hidden="true">
                <path d="M10 2.5 4 5v4.5c0 3.6 2.4 6.6 6 8 3.6-1.4 6-4.4 6-8V5l-6-2.5Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
                <path d="m7.4 10 1.9 1.9 3.4-3.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Independent site, not affiliated with the UN or any employer. Every Apply or Careers site button opens the employer&apos;s own website or application system.</span>
            </p>
            {employerTypes.length ? <nav aria-label="Employer types" className="mt-4">
              <ul className="flex flex-wrap gap-2">
                {employerTypes.map((t) => (
                  <li key={t.path}>
                    <Link
                      href={t.path}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white bg-paper px-3.5 py-1.5 text-sm font-semibold text-ink hover:border-brand hover:text-accent max-sm:min-h-11"
                    >
                      {t.label}
                      <span className="text-xs font-medium tabular-nums text-slate">{t.count.toLocaleString("en-US")}</span>
                    </Link>
                  </li>
                ))}
                {showTotal && unsorted > 0 ? (
                  <li className="self-center px-1 text-sm text-white">+{unsorted.toLocaleString("en-US")} {UNSORTED_LABEL}</li>
                ) : null}
              </ul>
            </nav> : null}
          </div>
        </div>
      </section>

      {/* Latest */}
      <div className="dots-soft border-b border-rule pb-14">
      <section className="wrap pt-8 sm:pt-12" aria-labelledby="latest-heading">
        <div className="flex items-end justify-between gap-4">
          <h2 id="latest-heading" className="text-ink">Recently posted</h2>
          <Link href="/jobs" className="hidden shrink-0 text-[0.95rem] font-medium text-accent hover:underline sm:inline">{showTotal ? `See all ${stats.active.toLocaleString("en-US")} jobs` : "See all jobs"}</Link>
        </div>
        <div className="mt-5">
          {latest.length ? (
            <>
              {/* One column, like /jobs: titles keep the row's width and the date chips line up. */}
              <JobList jobs={latest} mobileLimit={5} showNew={false} />
              <Link href="/jobs" className="btn btn-outline mt-4 w-full sm:hidden">
                {showTotal ? `See all ${stats.active.toLocaleString("en-US")} jobs` : "See all jobs"}
              </Link>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-rule p-8 text-slate">
              No vacancies have been imported yet. Once the first feed sync runs, the newest openings appear here.
            </div>
          )}
        </div>
      </section>
      {closingSoon.length ? (
        <section className="wrap pt-12" aria-labelledby="closing-heading">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 id="closing-heading" className="text-ink">Closing soon</h2>
              <p className="mt-1 text-[0.95rem] text-slate">Published closing dates in the next two weeks.</p>
            </div>
            <Link prefetch={false} href="/jobs?sort=deadline" className="shrink-0 text-[0.95rem] font-medium text-accent hover:underline">All by closing date</Link>
          </div>
          <div className="mt-5"><JobList jobs={closingSoon} /></div>
        </section>
      ) : null}
      {/* The week's numbers after the vacancies themselves. Phones get one compact module with the duty stations instead. */}
      <WeekInReviewStrip week={week} className="hidden sm:block sm:pt-12" />
      <PhoneWeekAndPlaces week={week} countries={countries} />
      {countries.length ? (
        <section className="wrap hidden pt-12 sm:block" aria-label="Browse by duty station">
          <div className="space-y-3">
            {countries.length ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:gap-3">
                {/* Wide screens already list the top 8 in the hero ("Where the jobs are now"), so this row goes on with the next 8 there. */}
                <span className="shrink-0 text-sm font-medium text-slate sm:w-28 sm:pt-1.5">
                  {hasMoreStations ? <><span className="lg:hidden">Duty stations</span><span className="max-lg:hidden">More duty stations</span></> : "Duty stations"}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {stations.slice(0, hasMoreStations ? 16 : 8).map((c, i) => (
                    <Link
                      key={c.slug}
                      prefetch={false}
                      href={`/locations/${c.slug}`}
                      className={`inline-flex items-center gap-2 rounded-lg border border-rule bg-paper px-3 py-1.5 text-sm font-semibold text-ink hover:border-accent hover:text-accent max-sm:min-h-11 ${hasMoreStations ? (i < 8 ? "lg:hidden" : "max-lg:hidden") : ""}`}
                    >
                      <Flag code={c.code} className="shadow-[0_0_0_1px_rgba(14,27,44,0.15)]" />
                      {compactCountryName(c.code, c.name)}
                      <span className="font-normal text-slate">{c.count}</span>
                    </Link>
                  ))}
                  <Link href="/locations" className="px-1 text-sm font-medium text-accent underline underline-offset-4">All locations</Link>
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
      </div>

      {/* Help before applying: our EPSO workbook (marked as our own) and the two guides, as cards instead of a
          strip of facts (the hero already says the site is independent and every Apply goes to the employer). */}
      <section className="wrap mt-12 grid gap-3 lg:grid-cols-[1.4fr_1fr_1fr]" aria-labelledby="help-heading">
        <h2 id="help-heading" className="sr-only">Help with applying</h2>
        <EpsoBook compact source="home" className="h-full" />
        {[
          { href: "/guides/how-to-read-a-un-vacancy", title: "How to read a UN vacancy", text: "Grades, contract types, who may apply and what the closing time means." },
          { href: "/about", title: "How 193 Flags works", text: "Where the vacancies come from and how often they are updated." },
        ].map((g) => (
          <Link key={g.href} href={g.href} className="flex flex-col gap-1 rounded-xl border border-rule bg-paper px-4 py-3.5 text-ink no-underline hover:border-accent">
            <span className="font-semibold text-accent">{g.title}</span>
            <span className="text-sm text-slate">{g.text}</span>
          </Link>
        ))}
      </section>

      {/* Browse. Phones: two links instead of the two long lists. */}
      <nav aria-label="Browse organizations and categories" className="wrap mt-10 grid grid-cols-2 gap-3 sm:hidden">
        {[
          { href: "/organizations", label: "Browse by organization", count: orgs.length },
          { href: "/categories", label: "Browse by category", count: categories.filter((c) => c.count > 0).length },
        ].map((l) => (
          <Link key={l.href} href={l.href} className="flex flex-col justify-between gap-2 rounded-xl border border-rule bg-paper px-4 py-3.5 font-semibold leading-snug text-ink hover:border-accent hover:text-accent">
            {l.label}
            {l.count ? <span className="text-sm font-normal text-slate">{l.count.toLocaleString("en-US")} with open jobs</span> : null}
          </Link>
        ))}
      </nav>
      <section className="wrap mt-14 hidden gap-12 sm:grid lg:grid-cols-2" aria-label="Browse">
        <div>
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
            <h2 className="text-ink">Browse by organization</h2>
            <Link href="/organizations" className="text-[0.95rem] font-medium text-accent hover:underline">All organizations</Link>
          </div>
          <ul className="mt-5 divide-y divide-rule border-y border-rule">
            {orgs.slice(0, 8).map((o) => (
              <li key={o.slug}>
                <Link prefetch={false} href={`/organizations/${o.slug}`} className="flex items-center gap-3 py-3 hover:bg-mist">
                  <span className="flex-1 text-ink">{o.name}</span>
                  <span className="pr-2 text-sm tabular-nums text-slate">{o.count} {o.count === 1 ? "job" : "jobs"}</span>
                </Link>
              </li>
            ))}
            {orgs.length === 0 ? <li className="py-3 text-slate">Organizations appear here after the first import.</li> : null}
          </ul>
        </div>
        <div>
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
            <h2 className="text-ink">Browse by career category</h2>
            <Link href="/categories" className="text-[0.95rem] font-medium text-accent hover:underline">All categories</Link>
          </div>
          <ul className="mt-5 grid grid-cols-1 gap-x-6 border-t border-rule sm:grid-cols-2">
            {categories.filter((c) => c.count > 0).map((c) => (
              <li key={c.slug} className="border-b border-rule">
                <Link prefetch={false} href={`/categories/${c.slug}`} className="flex items-baseline justify-between gap-3 py-3 hover:text-accent">
                  <span className="text-ink">{c.name}</span>
                  <span className="text-sm tabular-nums text-slate">{c.count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <Testimonials className="wrap mt-14" />

      {/* Alerts: one choice, weekly (free) or daily (trial) */}
      <section className="wrap mt-20" aria-labelledby="alerts-heading">
        {/* The heading and its line on top, the two choices side by side under them, equally tall: no empty blue beside the cards. */}
        <div className="bg-candy-band grid gap-6 rounded-2xl px-5 py-8 text-white sm:px-8">
          <div>
            <h2 id="alerts-heading" className="text-white">Get new jobs by email</h2>
            <p className="measure mt-2 leading-relaxed text-[#e3f1ff]">
              Pick a search once. We send you the new vacancies that match it, so you stop checking twenty careers sites.
            </p>
          </div>
          {siteConfig.freeWeeklyEmail ? (
            <AlertsChoice weeklyHref="/jobs?alert=1#search-alert" trialHref="/pricing/trial" source="home-daily" onBand />
          ) : (
            <AlertSignup source="home" tone="dark" />
          )}
        </div>
      </section>
    </>
  );
}
