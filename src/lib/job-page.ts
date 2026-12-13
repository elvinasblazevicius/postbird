/**
 * What a vacancy's own page needs beyond the vacancy itself: the newest listed copy when it is an
 * older copy of a vacancy posted twice, and the search an "email me vacancies like this" sign-up
 * follows. Server only.
 */
import { countryByCode } from "@/config/countries";
import { sql } from "@/lib/db";
import { isListed, jobsUrl, type JobFilters } from "@/lib/jobs";

/**
 * The newest listed copy of a vacancy posted more than once, or null when this vacancy is itself the
 * one that is listed (or has no other copy). Same rule as isListed in src/lib/jobs.ts: same title,
 * organization, place and closing date, the newer one wins; a copy still held doesn't count. The
 * older copy's page points its canonical here and carries no job markup.
 */
export async function newerListedCopy(id: number): Promise<{ id: number; slug: string } | null> {
  const rows = await sql<{ id: number; slug: string }[]>`
    select d.id::int as id, d.slug
    from jobs j join jobs d on d.id <> j.id
      and lower(btrim(d.title)) = lower(btrim(j.title))
      and d.organization_id is not distinct from j.organization_id
      and d.country_code is not distinct from j.country_code
      and lower(coalesce(d.city, d.location_text, '')) = lower(coalesce(j.city, j.location_text, ''))
      and d.deadline is not distinct from j.deadline
      and d.is_demo = j.is_demo
      and (coalesce(d.published_at, d.first_seen_at), d.id) > (coalesce(j.published_at, j.first_seen_at), j.id)
    where j.id = ${id} and d.status = 'active' and not d.held
      and (d.deadline is null or d.deadline >= (now() at time zone 'utc')::date)
    order by coalesce(d.published_at, d.first_seen_at) desc, d.id desc limit 1`;
  return rows[0] ?? null;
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
