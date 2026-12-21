import { OPEN_DAY_ZONE } from "@/lib/open-day";
import type { Metadata } from "next";
import { LISTING_SETTINGS } from "@/config/import";
import { cityIndexMin, cityPattern, CITY_PAGES, type CityPage } from "@/lib/city-pages";
import { sql } from "@/lib/db";
import { countJobs, countryFacets, isListed, jobsUrl, listColumns, organizationFacets, type JobFilters, type JobListItem } from "@/lib/jobs";

/**
 * Number of open jobs for a landing page's fixed filter: the same count as the list under it
 * (countJobs in src/lib/jobs.ts), so "11 open vacancies" and the cards always agree.
 */
export async function countFor(fixed: Partial<JobFilters>, includeDemo = true): Promise<number> {
  return countJobs({ ...fixed, excludeDemo: !includeDemo || undefined });
}

/** The contract types among the open jobs for a landing page's fixed organization (for its description). */
export async function jobTypesFor(fixed: { org: string }, includeDemo = true): Promise<Set<string>> {
  const rows = await sql<{ t: string }[]>`
    select distinct j.job_type as t from jobs j join organizations o on o.id = j.organization_id
    where o.slug = ${fixed.org} and j.job_type is not null and j.status = 'active'
      and (j.deadline is null or j.deadline >= (now() at time zone ${OPEN_DAY_ZONE})::date) and (${includeDemo} or not j.is_demo)`;
  return new Set(rows.map((r) => r.t));
}

/**
 * Metadata for a landing page. Pages with too few jobs, or with extra
 * filters applied, are kept out of search indexes to avoid thin/duplicate pages.
 * Filtered views get no canonical (it would point elsewhere and contradict the
 * noindex); the others point to themselves. noindex: true forces noindex
 * (e.g. the catch-all "Other" category).
 */
export function landingMetadata(opts: { title: string; description: string; path: string; count: number; filters: JobFilters; noindex?: boolean }): Metadata {
  const hasExtra = Object.entries(opts.filters).some(([k, v]) => k !== "page" && v);
  const thin = opts.count < LISTING_SETTINGS.minJobsForIndexedLandingPage;
  const canonical = opts.filters.page ? jobsUrl({ page: opts.filters.page }, opts.path) : opts.path;
  // Page 2 onwards is indexable with its own canonical, so it gets its own title (as /jobs does).
  const title = opts.filters.page && opts.filters.page > 1 ? `${opts.title} — page ${opts.filters.page}` : opts.title;
  return {
    title,
    description: opts.description,
    alternates: hasExtra ? undefined : { canonical },
    robots: thin || hasExtra || opts.noindex ? { index: false, follow: true } : undefined,
    openGraph: { title, description: opts.description, url: opts.path },
  };
}

// ── City pages (/locations/geneva; src/lib/city-pages.ts) ─────

/** A listing's city and location text as one folded string, for cityPattern. */
const cityText = () => sql`pb_fold(coalesce(j.city, '') || ' | ' || coalesce(j.location_text, ''))`;

/** Listed vacancies in a city: its country, and the city named (whole words) in the city or location. */
const inCity = (city: CityPage, includeDemo: boolean) =>
  sql`${isListed()} and (${includeDemo} or not j.is_demo) and j.country_code = ${city.code} and ${cityText()} ~ ${cityPattern(city)}`;

/** A page of a city's open vacancies, newest first, with the total: the count and the cards always agree. */
export async function cityJobs(city: CityPage, page = 1, pageSize: number = LISTING_SETTINGS.pageSize, includeDemo = true): Promise<{ items: JobListItem[]; total: number; pages: number }> {
  const where = inCity(city, includeDemo);
  const [items, [{ n }]] = await Promise.all([
    sql<JobListItem[]>`
      select ${listColumns()} from jobs j left join organizations o on o.id = j.organization_id
      where ${where}
      order by coalesce(j.published_at, j.first_seen_at) desc, j.id desc
      limit ${pageSize} offset ${(Math.max(1, page) - 1) * pageSize}`,
    sql<{ n: number }[]>`select count(*)::int as n from jobs j where ${where}`,
  ]);
  return { items, total: n, pages: Math.max(1, Math.ceil(n / pageSize)) };
}

/** How many open vacancies a city has (the same rule as cityJobs), for its metadata. */
export async function cityCount(city: CityPage, includeDemo = false): Promise<number> {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from jobs j where ${inCity(city, includeDemo)}`;
  return r.n;
}

/** The organizations with open vacancies in a city, most first (for its intro and links). */
export async function cityOrganizations(city: CityPage, includeDemo = true): Promise<{ slug: string; name: string; short_name: string | null; count: number }[]> {
  return sql<{ slug: string; name: string; short_name: string | null; count: number }[]>`
    select o.slug, o.name, o.short_name, count(*)::int as count
    from jobs j join organizations o on o.id = j.organization_id
    where ${inCity(city, includeDemo)}
    group by o.id order by count(*) desc, o.name`;
}

/**
 * Open vacancies per city page, in one query, cities without any left out: for the sitemap, the
 * list of cities on /locations and the links between city pages. Same rule as cityJobs.
 */
export async function cityCounts(includeDemo = false): Promise<{ city: CityPage; count: number }[]> {
  const rows = await sql<{ slug: string; n: number }[]>`
    select c.slug, count(*)::int as n
    from jobs j
    join unnest(${CITY_PAGES.map((c) => c.slug)}::text[], ${CITY_PAGES.map((c) => c.code)}::text[], ${CITY_PAGES.map(cityPattern)}::text[]) as c(slug, code, pattern)
      on j.country_code = c.code and ${cityText()} ~ c.pattern
    where ${isListed()} and (${includeDemo} or not j.is_demo)
    group by c.slug`;
  const bySlug = new Map(rows.map((r) => [r.slug, r.n]));
  return CITY_PAGES.flatMap((city) => (bySlug.get(city.slug) ? [{ city, count: bySlug.get(city.slug)! }] : []))
    .sort((a, b) => b.count - a.count || a.city.name.localeCompare(b.city.name));
}

/** How long the set of indexable city pages is kept per server (the vacancy page asks on every view). */
export const INDEXABLE_CITIES_TTL_MS = 10 * 60_000;
let indexableCities: { at: number; slugs: Set<string> } | null = null;

/**
 * The city pages search engines may index right now (enough open vacancies: cityIndexMin), for the
 * link from a vacancy's duty station: a vacancy page links only to a city page that is indexable.
 * One query (cityCounts) at most every INDEXABLE_CITIES_TTL_MS per server; empty when it fails.
 */
export async function indexableCitySlugs(now = Date.now()): Promise<Set<string>> {
  if (indexableCities && now - indexableCities.at < INDEXABLE_CITIES_TTL_MS) return indexableCities.slugs;
  try {
    const slugs = new Set((await cityCounts(false)).filter((c) => c.count >= cityIndexMin(c.city)).map((c) => c.city.slug));
    indexableCities = { at: now, slugs };
    return slugs;
  } catch {
    return indexableCities?.slugs ?? new Set();
  }
}

/** Forgets the kept set (tests). */
export function resetIndexableCities(): void {
  indexableCities = null;
}

// ── Where the vacancies come from (/about and /sources say the same) ──

/**
 * "every 2 hours": how often the sources were read, from how many imports finished in the past 7
 * days. The scheduled import is set to run about hourly, but scheduled runs are often dropped, so
 * the pages state what the import history shows. Without history: "every few hours". Pure, so tested.
 */
export function importIntervalPhrase(runsPastWeek: number): string {
  if (!Number.isFinite(runsPastWeek) || runsPastWeek < 1) return "every few hours";
  const hours = 168 / runsPastWeek;
  if (hours < 1.5) return "every hour";
  if (hours >= 20) return "about once a day";
  return `every ${Math.round(hours)} hours`;
}

/** The one statement of where the vacancies come from, on /about and /sources alike. It names no job board. */
export function sourcesStatement(interval: string): string {
  return `We collect vacancies from public job feeds ${interval}, then read each employer's own vacancy page for details the feed leaves out.`;
}

/** Imports that finished reading the sources: the last one, and how many in the past 7 days. */
export async function importHistory(): Promise<{ last: Date | null; week: number }> {
  const [r] = await sql<{ last: Date | null; week: number }[]>`
    select max(finished_at) as last, count(*) filter (where finished_at >= now() - interval '7 days')::int as week
    from sync_runs where status in ('success', 'partial') and finished_at is not null`;
  return { last: r?.last ?? null, week: r?.week ?? 0 };
}

// ── Sources and coverage (/sources) ───────────────────────────

export type CoverageNumbers = {
  /** Open vacancies listed now (demo listings left out, as everywhere search engines look). */
  vacancies: number;
  /** Organizations with open vacancies now, with how many each. */
  organizations: { slug: string; name: string; org_type: string | null; count: number }[];
  countries: number;
  /** When an import last finished reading the sources (import history), and how many did in the past 7 days. */
  lastChecked: Date | null;
  checksPastWeek: number;
};

/** The real numbers behind the "Sources and coverage" page: counted from the listings and the import history, nothing estimated. */
export async function coverageNumbers(): Promise<CoverageNumbers> {
  const [vacancies, orgs, countries, checks] = await Promise.all([countFor({}, false), organizationFacets(2000, false), countryFacets(false), importHistory()]);
  return {
    vacancies,
    organizations: orgs.map((o) => ({ slug: o.slug, name: o.name, org_type: o.org_type, count: o.count })),
    countries: countries.length,
    lastChecked: checks.last,
    checksPastWeek: checks.week,
  };
}
