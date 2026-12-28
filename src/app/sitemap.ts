import type { MetadataRoute } from "next";
import { LISTING_SETTINGS } from "@/config/import";
import { categoryFacets, countryFacets, organizationFacets, regionFacets } from "@/lib/jobs";
import { BILLING_LIVE } from "@/lib/billing/live";
import { EMPLOYER_TYPE_PAGES } from "@/lib/employer-types";
import { JOB_TYPE_PAGES } from "@/lib/job-type-pages";
import { cityIndexMin } from "@/lib/city-pages";
import { sitemapJobs } from "@/lib/job-page";
import { cityCounts, countFor } from "@/lib/landing";
import { absoluteUrl, jobPath, siteConfig } from "@/lib/site";
import { LOCAL_PAY_PATH, LOCAL_PAY_STATIONS } from "@/lib/local-pay";

export const dynamic = "force-dynamic";

/**
 * Only pages worth indexing: open, non-demo jobs and landing pages with enough jobs.
 * lastModified is given only where it is a real date: each job's last change,
 * and for the homepage and /jobs (which list every job) the newest of those.
 * Other pages have no lastmod rather than an invented one.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const min = LISTING_SETTINGS.minJobsForIndexedLandingPage;
  const [jobs, orgs, cats, countries, remote, regions, typeCounts, cities, jobTypeCounts] = await Promise.all([
    // An older copy of a vacancy posted twice isn't listed here when its newer copy is indexable (its canonical points there).
    sitemapJobs(),
    organizationFacets(500, false),
    categoryFacets(false),
    countryFacets(false),
    countFor({ remote: true }, false),
    regionFacets(false),
    Promise.all(EMPLOYER_TYPE_PAGES.map((t) => countFor({ orgtype: [t.orgtype] }, false))),
    cityCounts(false),
    Promise.all(JOB_TYPE_PAGES.map((t) => countFor({ type: t.types }, false))),
  ]);
  const newest = jobs.reduce<Date | undefined>((max, j) => (!max || j.updated_at > max ? j.updated_at : max), undefined);

  const staticPages: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/"), lastModified: newest, changeFrequency: "hourly", priority: 1 },
    { url: absoluteUrl("/jobs"), lastModified: newest, changeFrequency: "hourly", priority: 0.9 },
    { url: absoluteUrl("/organizations"), changeFrequency: "daily", priority: 0.6 },
    { url: absoluteUrl("/categories"), changeFrequency: "daily", priority: 0.6 },
    { url: absoluteUrl("/locations"), changeFrequency: "daily", priority: 0.5 },
    // /alerts is the free weekly email; without it, once billing is live, /alerts redirects to the trial page.
    ...(BILLING_LIVE && !siteConfig.freeWeeklyEmail ? [] : [{ url: absoluteUrl("/alerts"), changeFrequency: "monthly" as const, priority: 0.4 }]),
    { url: absoluteUrl("/resources"), changeFrequency: "monthly", priority: 0.4 },
    { url: absoluteUrl("/grades"), changeFrequency: "yearly", priority: 0.3 },
    { url: absoluteUrl("/guides/how-to-read-a-un-vacancy"), changeFrequency: "yearly", priority: 0.3 },
    { url: absoluteUrl("/guides/how-to-get-a-un-job"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/un-cover-letter"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/un-competency-based-interview"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/un-salaries"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/un-internships"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/jpo-programme"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/un-young-professionals-programme"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/un-volunteers"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/epso-exams"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/guides/eu-blue-book-traineeship"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl(LOCAL_PAY_PATH), changeFrequency: "monthly", priority: 0.5 },
    ...LOCAL_PAY_STATIONS.map((st) => ({ url: absoluteUrl(`${LOCAL_PAY_PATH}/${st.slug}`), changeFrequency: "monthly" as const, priority: 0.4 })),
    { url: absoluteUrl("/pricing"), changeFrequency: "monthly", priority: 0.3 },
    { url: absoluteUrl("/about"), changeFrequency: "monthly", priority: 0.3 },
    { url: absoluteUrl("/sources"), changeFrequency: "daily", priority: 0.3 },
    { url: absoluteUrl("/help"), changeFrequency: "monthly", priority: 0.3 },
  ];
  if (remote >= min) staticPages.push({ url: absoluteUrl("/remote-jobs"), changeFrequency: "daily", priority: 0.8 });
  EMPLOYER_TYPE_PAGES.forEach((t, i) => {
    if (typeCounts[i] >= min) staticPages.push({ url: absoluteUrl(t.path), changeFrequency: "daily", priority: 0.8 });
  });
  // Pages by kind of post (/internships, /consultancies…), with the same threshold.
  JOB_TYPE_PAGES.forEach((t, i) => {
    if (jobTypeCounts[i] >= min) staticPages.push({ url: absoluteUrl(t.path), changeFrequency: "daily", priority: 0.8 });
  });

  return [
    ...staticPages,
    ...orgs.filter((o) => o.count >= min).map((o) => ({ url: absoluteUrl(`/organizations/${o.slug}`), changeFrequency: "daily" as const, priority: 0.7 })),
    // "Other" is noindex (see categories/[slug]), so it isn't listed.
    ...cats.filter((c) => c.count >= min && c.slug !== "other").map((c) => ({ url: absoluteUrl(`/categories/${c.slug}`), changeFrequency: "daily" as const, priority: 0.7 })),
    ...regions.filter((r) => r.count >= min).map((r) => ({ url: absoluteUrl(`/locations/${r.slug}`), changeFrequency: "daily" as const, priority: 0.6 })),
    ...countries.filter((c) => c.count >= min).map((c) => ({ url: absoluteUrl(`/locations/${c.slug}`), changeFrequency: "daily" as const, priority: 0.6 })),
    // City pages (src/lib/city-pages.ts), only those with enough vacancies (more for a city without a checked intro).
    ...cities.filter((c) => c.count >= cityIndexMin(c.city)).map((c) => ({ url: absoluteUrl(`/locations/${c.city.slug}`), changeFrequency: "daily" as const, priority: 0.6 })),
    ...jobs.map((j) => ({ url: absoluteUrl(jobPath(j)), lastModified: j.updated_at, changeFrequency: "weekly" as const, priority: 0.5 })),
  ];
}
