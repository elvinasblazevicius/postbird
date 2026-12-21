/**
 * What a vacancy's own page needs beyond the vacancy itself: the copy search engines should index
 * when it is an older copy of a vacancy posted twice, the vacancy pages in the sitemap, and the
 * search an "email me vacancies like this" sign-up follows. Server only.
 */
import { OPEN_DAY_ZONE } from "@/lib/open-day";
import { categoryBySlug } from "@/config/categories";
import { countryByCode, countryBySlug } from "@/config/countries";
import { LISTING_SETTINGS } from "@/config/import";
import { sql } from "@/lib/db";
import { SAVED_REMINDER_DAYS } from "@/lib/email-templates";
import { filtersFromQuery, isListed, jobsUrl, type JobFilters } from "@/lib/jobs";

/**
 * `d` is a newer open copy of the vacancy `j` (aliases of `jobs`): the same rule as isListed in
 * src/lib/jobs.ts (same title, organization, place and closing date; a copy still held doesn't
 * count), written once here for the vacancy page's canonical and the sitemap.
 */
const newerOpenCopy = () => sql`
  d.id <> j.id and d.status = 'active' and not d.held
  and (d.deadline is null or d.deadline >= (now() at time zone ${OPEN_DAY_ZONE})::date)
  and lower(btrim(d.title)) = lower(btrim(j.title))
  and d.organization_id is not distinct from j.organization_id
  and d.country_code is not distinct from j.country_code
  and lower(coalesce(d.city, d.location_text, '')) = lower(coalesce(j.city, j.location_text, ''))
  and d.deadline is not distinct from j.deadline
  and d.is_demo = j.is_demo
  and (coalesce(d.published_at, d.first_seen_at), d.id) > (coalesce(j.published_at, j.first_seen_at), j.id)`;

/** A page with a text of its own (or any page, on a site that indexes pages without one): what search engines may index. */
const hasOwnText = (alias: "d" | "j", indexWithoutText: boolean) =>
  alias === "d" ? sql`(${indexWithoutText} or d.summary is not null or d.description_html is not null)` : sql`(${indexWithoutText} or j.summary is not null or j.description_html is not null)`;

/**
 * For an older copy of a vacancy posted more than once: the newest newer copy whose own page search
 * engines may index, or null (this is the copy to index, or there is no other copy). The older
 * copy's page points its canonical there and carries no job markup. A newer copy without a text is
 * noindex, so it is never a canonical target: pointing at it would drop the vacancy from search.
 */
export async function newerIndexableCopy(id: number, indexWithoutText: boolean = LISTING_SETTINGS.indexJobsWithoutDescription): Promise<{ id: number; slug: string } | null> {
  const rows = await sql<{ id: number; slug: string }[]>`
    select d.id::int as id, d.slug
    from jobs j join jobs d on ${newerOpenCopy()}
    where j.id = ${id} and ${hasOwnText("d", indexWithoutText)}
    order by coalesce(d.published_at, d.first_seen_at) desc, d.id desc limit 1`;
  return rows[0] ?? null;
}

/**
 * The vacancy pages offered to search engines (the sitemap): open, not held, not demo data, with a
 * text of their own, and not an older copy of a vacancy whose newer copy is itself indexable (that
 * older page's canonical points to the newer one; see newerIndexableCopy).
 */
export async function sitemapJobs(limit = 45_000, indexWithoutText: boolean = LISTING_SETTINGS.indexJobsWithoutDescription): Promise<{ id: number; slug: string; updated_at: Date }[]> {
  return sql<{ id: number; slug: string; updated_at: Date }[]>`
    select j.id::int as id, j.slug, j.updated_at from jobs j
    where j.status = 'active' and not j.held and not j.is_demo
      and (j.deadline is null or j.deadline >= (now() at time zone ${OPEN_DAY_ZONE})::date)
      and ${hasOwnText("j", indexWithoutText)}
      and not exists (select 1 from jobs d where ${newerOpenCopy()} and ${hasOwnText("d", indexWithoutText)})
    order by coalesce(j.published_at, j.first_seen_at) desc, j.id desc limit ${limit}`;
}

/** A search followed by a weekly email should have at least this many open vacancies today, or it would rarely bring anything. */
export const ALERT_MIN_OPEN = 5;

export type AlertCounts = { all: number; categoryCountry: number; category: number; orgCountry: number; org: number };

/**
 * The saved search for "vacancies like this", from the vacancy's category, organization and
 * country: all three when at least ALERT_MIN_OPEN vacancies are open for them today, otherwise the
 * widest-fitting of category and country, then the category alone. A vacancy in the catch-all
 * "Other" category follows its organization (in the country, when enough are open there). Returned
 * as a /jobs query string ("" = every new vacancy). Pure, so it is unit-tested.
 */
export function chooseAlertSearch(job: { category: string; org_slug: string | null; country_code: string | null }, counts: AlertCounts): string {
  const category = job.category && job.category !== "other" ? [job.category] : undefined;
  const org = job.org_slug ? [job.org_slug] : undefined;
  const countrySlug = countryByCode(job.country_code)?.slug;
  const country = countrySlug ? [countrySlug] : undefined;
  const enough = (n: number) => n >= ALERT_MIN_OPEN;
  let f: JobFilters;
  if (category) {
    if (org && country && enough(counts.all)) f = { category, org, country };
    else if (country && enough(counts.categoryCountry)) f = { category, country };
    else f = { category };
  } else if (org) {
    f = country && enough(counts.orgCountry) ? { org, country } : { org };
  } else {
    f = country ? { country } : {};
  }
  return jobsUrl(f).replace(/^\/jobs\??/, "");
}

/** The search for "Get vacancies like this by email" on a vacancy's page (see chooseAlertSearch). One small query. */
export async function alertSearchFor(job: { id: number; category: string; org_slug: string | null; country_code: string | null }): Promise<string> {
  const zero: AlertCounts = { all: 0, categoryCountry: 0, category: 0, orgCountry: 0, org: 0 };
  const cat = job.category;
  const org = job.org_slug ?? "";
  const cc = job.country_code ?? "";
  const counts = await sql<AlertCounts[]>`
    select count(*) filter (where j.category = ${cat} and o.slug = ${org} and j.country_code = ${cc})::int as "all",
           count(*) filter (where j.category = ${cat} and j.country_code = ${cc})::int as "categoryCountry",
           count(*) filter (where j.category = ${cat})::int as category,
           count(*) filter (where o.slug = ${org} and j.country_code = ${cc})::int as "orgCountry",
           count(*) filter (where o.slug = ${org})::int as org
    from jobs j left join organizations o on o.id = j.organization_id
    where ${isListed()} and not j.is_demo and (j.category = ${cat} or o.slug = ${org})`
    .then((r) => r[0] ?? zero)
    .catch(() => zero);
  return chooseAlertSearch(job, counts);
}

/**
 * The search chosen by chooseAlertSearch in words, as describeSearch (src/lib/saved-searches.ts)
 * would put it ("Health jobs, at UNICEF, in Kenya"), from what the page already has: the
 * organization's name comes from the vacancy, so no query is needed. Null for "every new vacancy".
 */
export function alertSearchLabel(search: string, job: { org_name: string | null; org_slug: string | null }): string | null {
  const f = filtersFromQuery(search);
  const parts = [
    ...(f.category ?? []).map((c) => `${categoryBySlug(c)?.name ?? c} jobs`),
    ...(f.org ?? []).map((o) => `at ${o === job.org_slug && job.org_name ? job.org_name : o}`),
    ...(f.country ?? []).map((c) => `in ${countryBySlug(c)?.name ?? c}`),
  ];
  return parts.length ? parts.join(", ") : null;
}

/**
 * Whether "Premium reminds you 3 days before it closes" can still come true for a vacancy closing
 * in `daysLeft` days: only with a closing date, and with at least a day to go before the reminder
 * day (SAVED_REMINDER_DAYS). A vacancy closing sooner can't be reminded of 3 days ahead any more.
 */
export function reminderCanCome(daysLeft: number | null): boolean {
  return daysLeft !== null && daysLeft >= SAVED_REMINDER_DAYS + 1;
}
