import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JobList } from "@/components/job-card";
import { JobsBrowser } from "@/components/jobs-browser";
import { Flag } from "@/components/flag";
import { PageHeader } from "@/components/page-header";
import { countryByCode, countryBySlug } from "@/config/countries";
import { LISTING_SETTINGS } from "@/config/import";
import { regionBySlug } from "@/config/regions";
import { cityIndexMin, cityIntro, cityPageBySlug, cityWithCountry, type CityPage } from "@/lib/city-pages";
import { joinNames, listName } from "@/lib/coverage";
import { jobsUrl, parseFilters, type JobFilters } from "@/lib/jobs";
import { cityCount, cityCounts, cityJobs, cityOrganizations, countFor, landingMetadata } from "@/lib/landing";
import { siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** A country (e.g. /locations/kenya) or a world region (e.g. /locations/africa). */
function resolve(slug: string): { name: string; fixed: Partial<JobFilters>; isRegion: boolean; code?: string } | null {
  const country = countryBySlug(slug);
  if (country) return { name: country.name, fixed: { country: [slug] }, isRegion: false, code: country.code };
  const region = regionBySlug(slug);
  if (region) return { name: region.name, fixed: { region: [slug] }, isRegion: true };
  return null;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const place = resolve(slug);
  if (!place) {
    // A duty station (e.g. /locations/geneva; src/lib/city-pages.ts).
    const city = cityPageBySlug(slug);
    if (!city) return { title: "Location not found" }; // the 404 page adds the noindex tag
    const [count, orgs] = await Promise.all([cityCount(city, false), cityOrganizations(city, false)]);
    const names = orgs.slice(0, 3).map((o) => listName(o.name, o.short_name));
    // "at WHO, IOM and UNHCR", or "at WHO, IOM, UNHCR and other organizations" when there are more.
    const at = !names.length ? "" : orgs.length > names.length ? ` at ${names.join(", ")} and other organizations` : ` at ${joinNames(names)}`;
    return landingMetadata({
      title: `UN and international organization jobs in ${city.name}`,
      description: `${count === 1 ? "1 open vacancy" : `${count} open vacancies`} in ${cityWithCountry(city)}${at}, with closing dates and links to each employer's own website.`,
      path: `/locations/${slug}`,
      count,
      filters: parseFilters(await searchParams),
      // A city without a checked intro needs more vacancies to be worth indexing (cityIndexMin).
      noindex: count < cityIndexMin(city),
    });
  }
  const count = await countFor(place.fixed, false);
  return landingMetadata({
    title: `UN and international organization jobs in ${place.name}`,
    description: `${count} open ${count === 1 ? "vacancy" : "vacancies"} in ${place.name} at UN agencies and international organizations, with application deadlines and links to each employer's own website.`,
    path: `/locations/${slug}`,
    count,
    filters: parseFilters(await searchParams),
  });
}

const linkClass = "inline-flex min-h-11 items-center font-medium text-accent underline-offset-2 hover:underline sm:min-h-0";

/** A city's page: its open vacancies (newest first, the normal cards), who posts them, and where to look next. */
async function CityListing({ city, page }: { city: CityPage; page: number }) {
  const base = `/locations/${city.slug}`;
  const [result, orgs, counts] = await Promise.all([cityJobs(city, page), cityOrganizations(city), cityCounts(true).catch(() => [])]);
  // Pages past the end (old links, guessed addresses) are a 404 rather than an empty page.
  if (page > result.pages) notFound();
  const country = countryByCode(city.code);
  // Other cities worth a visit (indexable pages only): those in the same country first, then the ones with the most vacancies.
  const otherCities = counts.filter((c) => c.city.slug !== city.slug && c.count >= cityIndexMin(c.city));
  const nearby = [...otherCities.filter((c) => c.city.code === city.code), ...otherCities.filter((c) => c.city.code !== city.code)].slice(0, 8);
  const from = (page - 1) * LISTING_SETTINGS.pageSize + 1;
  const alertHref = siteConfig.freeWeeklyEmail && country ? `/alerts?search=${encodeURIComponent(`country=${country.slug}`)}#alert-signup` : null;
  return (
    <>
      <PageHeader
        title={`Jobs in ${city.name}`}
        badge={<Flag code={city.code} className="h-9! rounded-md shadow-[0_0_0_1px_rgba(255,255,255,0.4)]" />}
        crumbs={[
          { href: "/", label: "Home" },
          { href: "/locations", label: "Locations" },
          ...(country ? [{ href: `/locations/${country.slug}`, label: country.name }] : []),
          { href: base, label: city.name },
        ]}
        intro={cityIntro(city, { count: result.total, orgs: orgs.map((o) => ({ name: listName(o.name, o.short_name), count: o.count })) })}
      />
      <div className="mx-auto max-w-[78rem] px-4 py-8 sm:px-6">
        {result.total ? (
          <section aria-labelledby="city-jobs-heading">
            <h2 id="city-jobs-heading" className="text-[1.3rem] font-semibold leading-tight text-ink">
              {result.total === 1 ? "1 open vacancy" : `${result.total.toLocaleString("en-US")} open vacancies`} in {city.name}
              {result.pages > 1 ? <span className="ml-2 text-[0.95rem] font-normal text-slate">showing {from}–{from + result.items.length - 1}, newest first</span> : null}
            </h2>
            <div className="mt-4"><JobList jobs={result.items} headingLevel={3} showNew={false} /></div>
            {result.pages > 1 ? (
              <nav aria-label="Pagination" className="mt-8 flex flex-wrap items-center gap-3">
                {page > 1 ? <Link rel="prev" href={jobsUrl({ page: page - 1 }, base)} className="inline-flex min-h-11 items-center rounded-lg border border-rule px-4 text-sm font-medium text-ink hover:bg-mist">Previous</Link> : null}
                <span className="text-sm text-slate">Page {page} of {result.pages}</span>
                {page < result.pages ? <Link rel="next" href={jobsUrl({ page: page + 1 }, base)} className="inline-flex min-h-11 items-center rounded-lg border border-rule px-4 text-sm font-medium text-ink hover:bg-mist">Next</Link> : null}
              </nav>
            ) : null}
          </section>
        ) : (
          <div className="rounded-xl border border-dashed border-rule p-6">
            <p className="text-ink">No open vacancies in {city.name} are listed right now.</p>
            {country ? <p className="mt-3"><Link href={`/locations/${country.slug}`} className="font-medium text-accent underline">See vacancies in {country.name}</Link></p> : null}
          </div>
        )}

        <nav aria-labelledby="related-heading" className="mt-12 border-t border-rule pt-6">
          <h2 id="related-heading" className="text-[1.2rem] font-semibold leading-tight text-ink">More places to look</h2>
          <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[0.95rem]">
            {country ? <li><Link href={`/locations/${country.slug}`} className={linkClass}>All vacancies in {country.name}, with filters</Link></li> : null}
            <li><Link href="/remote-jobs" className={linkClass}>Remote and home-based jobs</Link></li>
            {alertHref ? <li><Link href={alertHref} className={linkClass}>Get new vacancies in {country!.name} by email</Link></li> : null}
          </ul>
          {orgs.length ? (
            <>
              <h3 className="mt-6 text-sm font-semibold text-slate">Organizations with vacancies in {city.name}</h3>
              <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-[0.95rem]">
                {orgs.slice(0, 10).map((o) => (
                  <li key={o.slug}><Link href={`/organizations/${o.slug}`} className={linkClass}>{listName(o.name, o.short_name)} <span className="ml-1.5 text-sm font-normal tabular-nums text-slate">{o.count}</span></Link></li>
                ))}
              </ul>
            </>
          ) : null}
          {nearby.length ? (
            <>
              <h3 className="mt-6 text-sm font-semibold text-slate">Other cities</h3>
              <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-[0.95rem]">
                {nearby.map((c) => (
                  <li key={c.city.slug}><Link href={`/locations/${c.city.slug}`} className={linkClass}>{c.city.name} <span className="ml-1.5 text-sm font-normal tabular-nums text-slate">{c.count}</span></Link></li>
                ))}
              </ul>
            </>
          ) : null}
        </nav>
      </div>
    </>
  );
}

export default async function LocationPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const place = resolve(slug);
  const filters = parseFilters(await searchParams);
  if (!place) {
    const city = cityPageBySlug(slug);
    if (!city) notFound();
    return <CityListing city={city} page={filters.page ?? 1} />;
  }
  delete filters.country;
  delete filters.region;
  return (
    <>
      <PageHeader
        title={`Jobs in ${place.name}`}
        badge={place.code ? <Flag code={place.code} className="h-9! rounded-md shadow-[0_0_0_1px_rgba(255,255,255,0.4)]" /> : undefined}
        crumbs={[{ href: "/", label: "Home" }, { href: "/locations", label: "Locations" }, { href: `/locations/${slug}`, label: place.name }]}
        intro={`Vacancies with a duty station in ${place.isRegion ? "this region" : place.name}. Home-based roles are listed separately under remote jobs.`}
      />
      <div className="mx-auto max-w-[78rem] px-4 py-8 sm:px-6">
        <JobsBrowser filters={filters} fixed={place.fixed} base={`/locations/${slug}`} />
      </div>
    </>
  );
}
