import Link from "next/link";
import { Flag } from "@/components/flag";
import { JobAlertSignup } from "@/components/job-alert-signup";
import { JobList } from "@/components/job-card";
import { Breadcrumbs } from "@/components/page-header";
import { countryByCode } from "@/config/countries";
import { searchJobs, similarJobs, type JobDetail, type JobListItem } from "@/lib/jobs";
import { alertSearchFor, alertSearchLabel } from "@/lib/job-page";
import { categoryName, formatDate, locationLabel, NOT_SPECIFIED } from "@/lib/site";
import { titleLanguage } from "@/lib/title-language";

/** How many similar open vacancies a closed vacancy's page shows. */
export const CLOSED_PAGE_SIMILAR = 5;

/**
 * Up to CLOSED_PAGE_SIMILAR open vacancies like a closed one: at the same organization or in the
 * same category first (similarJobs), topped up with others in the same country. Only listed
 * vacancies, from the same queries as the lists.
 */
export async function similarOpenJobs(job: JobDetail): Promise<JobListItem[]> {
  const similar = await similarJobs(job, CLOSED_PAGE_SIMILAR).catch(() => [] as JobListItem[]);
  const country = countryByCode(job.country_code);
  if (similar.length >= CLOSED_PAGE_SIMILAR || !country) return similar;
  // Demo listings only beside a demo vacancy (as in similarJobs).
  const inCountry = await searchJobs({ country: [country.slug], excludeDemo: !job.is_demo || undefined }, CLOSED_PAGE_SIMILAR * 2).then((r) => r.items).catch(() => [] as JobListItem[]);
  const seen = new Set([job.id, ...similar.map((j) => j.id)]);
  return [...similar, ...inCountry.filter((j) => !seen.has(j.id))].slice(0, CLOSED_PAGE_SIMILAR);
}

/** "This vacancy closed on 3 Dec 2026." when its published closing date has passed, otherwise that it is no longer open. */
export function closedLine(job: { deadline: string | null }, today = new Date().toISOString().slice(0, 10)): string {
  return job.deadline && job.deadline < today ? `This vacancy closed on ${formatDate(job.deadline)}.` : "This vacancy is no longer open.";
}

/**
 * The page of a vacancy that has closed. Served as a normal page (HTTP 200) that search engines are
 * told not to index (see generateMetadata) and without job markup: people arriving from an alert
 * email, a shared link or an old search result see what it was, similar vacancies that are open, and
 * an email sign-up for vacancies like it. Vacancies deleted for good, and unknown addresses, are a real 404.
 */
export async function ClosedJobPage({ job }: { job: JobDetail }) {
  const [similar, search] = await Promise.all([similarOpenJobs(job), alertSearchFor(job)]);
  const label = alertSearchLabel(search, job);
  const category = job.category !== "other" ? categoryName(job.category) : null;
  const where = locationLabel(job);
  const lang = titleLanguage(job.title);
  return (
    <>
      <div className="brand-band">
        <div className="mx-auto max-w-3xl px-4 pb-8 pt-7 sm:px-6">
          <Breadcrumbs
            back={{ href: "/jobs", label: "Jobs" }}
            items={[
              { href: "/", label: "Home" },
              { href: "/jobs", label: "Jobs" },
              ...(job.org_slug ? [{ href: `/organizations/${job.org_slug}`, label: job.org_short ?? job.org_name ?? "Organization" }] : []),
            ]}
          />
          <p className="mt-5">
            <span className="inline-flex rounded-full bg-due-none-bg px-3 py-1 text-sm font-semibold text-ink">Closed</span>
          </p>
          <h1 lang={lang?.code} className="mt-3 text-[1.6rem] font-semibold leading-tight text-ink sm:text-[2.1rem]">{job.title}</h1>
          <p className="mt-2 text-lg text-ink">
            {job.org_slug ? <Link href={`/organizations/${job.org_slug}`} className="text-accent hover:underline">{job.org_name}</Link> : job.org_name ?? null}
          </p>
          {where !== NOT_SPECIFIED ? (
            <p className="mt-1 text-slate">
              <Flag code={job.country_code} className="mr-1.5 align-[-0.1em] shadow-[0_0_0_1px_rgba(14,31,61,0.15)]" />
              {where}
            </p>
          ) : null}
          <p className="mt-4 text-[1.05rem] font-semibold text-ink">{closedLine(job)}</p>
          <p className="mt-1 text-[0.95rem] text-slate">Applications are no longer accepted. Similar vacancies that are open are below.</p>
        </div>
      </div>

      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <section aria-labelledby="similar-heading">
          <h2 id="similar-heading" className="text-[1.3rem] font-semibold leading-tight text-ink">Similar open vacancies</h2>
          {similar.length ? (
            <div className="mt-4"><JobList jobs={similar} headingLevel={3} /></div>
          ) : (
            <p className="mt-2 text-slate">There are no similar open vacancies right now.</p>
          )}
          <p className="mt-5 flex flex-wrap gap-3">
            {job.org_slug ? (
              <Link href={`/organizations/${job.org_slug}`} className="inline-flex min-h-11 items-center rounded-lg border border-rule px-4 font-medium text-ink hover:bg-mist">
                Open vacancies at {job.org_short ?? job.org_name}
              </Link>
            ) : null}
            {category ? (
              <Link href={`/categories/${job.category}`} className="inline-flex min-h-11 items-center rounded-lg border border-rule px-4 font-medium text-ink hover:bg-mist">
                Open {category} jobs
              </Link>
            ) : null}
            <Link href="/jobs" className="inline-flex min-h-11 items-center rounded-lg border border-rule px-4 font-medium text-ink hover:bg-mist">All open vacancies</Link>
          </p>
        </section>

        <JobAlertSignup search={search} label={label} source="closed-job" className="mt-10" />
      </div>
    </>
  );
}
