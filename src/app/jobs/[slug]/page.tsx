import { mayHaveClosedNote } from "@/lib/until-filled";
import type { Metadata } from "next";
import { Flag } from "@/components/flag";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { EpsoBook, isEuInstitution } from "@/components/epso-book";
import { PartnerCard } from "@/components/partner-card";
import { deadlineTone, JobList, Tag } from "@/components/job-card";
import { JobAlertSignup } from "@/components/job-alert-signup";
import { SaveButton, SaveReminderHint, ShareButton } from "@/components/job-tools";
import { Breadcrumbs } from "@/components/page-header";
import { ApplyLink, TrackOnMount } from "@/components/tracking";
import { categoryBySlug } from "@/config/categories";
import { countryByCode } from "@/config/countries";
import { LISTING_SETTINGS } from "@/config/import";
import { applyLinkKind } from "@/lib/apply-link";
import { guidesFor } from "@/lib/guide-links";
import { displayGrade, gradeHint, isLocalOnly, payScaleFor, whoCanApplyLine } from "@/lib/grades";
import { payEstimate, payEstimateLabel } from "@/lib/pay-estimate";
import { ORG_TYPES, regionOf } from "@/config/regions";
import { EMPLOYER_TYPE_PAGES } from "@/lib/employer-types";
import { moreInCategory, organizationPostingMix, POSTING_MIX_DAYS, searchJobs, type JobDetail, type JobListItem } from "@/lib/jobs";
import { indexableCitySlugs } from "@/lib/landing";
import { cityPageFor } from "@/lib/city-pages";
import { alertSearchFor, alertSearchLabel, reminderCanCome } from "@/lib/job-page";
import { jobPostingLd } from "@/lib/job-posting";
import { shownDescription } from "@/lib/vacancy-text";
import { jobTypePageFor } from "@/lib/job-type-pages";
import { usuallyPosts } from "@/lib/org-profile";
import { orgInText } from "@/lib/org-names";
import { applyTarget } from "@/lib/recruitment-system";
import { extraLocation } from "@/lib/place-text";
import { titleLanguage } from "@/lib/title-language";
import { absoluteUrl, daysUntil, isLastHours, jsonLd, deadlineLabel, formatDate, formatShortDate, jobPath, saysRemote, locationLabel, NOT_SPECIFIED, siteConfig } from "@/lib/site";
import { closesLead } from "@/lib/deadline-words";
import { jobMetaDescription } from "@/lib/job-meta";
import { LocalCloses } from "@/components/local-closes";
import { ClosedJobPage } from "./closed-page";
import { isJobIndexable, isJobOpen as isOpen, loadJob, loadNewerCopy } from "./job-data";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

const WEEKDAY_LONG = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });

function hasDescription(job: JobDetail) {
  return Boolean(job.description_html || job.page_html || job.summary);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const job = await loadJob((await params).slug);
  if (!job) return { title: "Vacancy not found" }; // the 404 page adds the noindex tag
  // A closed vacancy's page stays for visitors (ClosedJobPage) but is kept out of search indexes; no canonical, which would contradict that.
  if (!isOpen(job)) {
    return {
      title: `Closed: ${job.title}${job.org_name ? ` — ${job.org_name}` : ""}`,
      description: `This vacancy${job.org_name ? ` at ${job.org_name}` : ""} has closed. See similar vacancies that are open.`,
      robots: { index: false, follow: true },
    };
  }
  const where = locationLabel(job);
  const title = `${job.title}${job.org_name ? ` — ${job.org_name}` : ""}${where !== NOT_SPECIFIED ? `, ${where}` : ""}`;
  // Title, employer, place and closing date first, then the summary without employer boilerplate (src/lib/job-meta.ts).
  const description = jobMetaDescription({
    title: job.title,
    org: job.org_name,
    where: where !== NOT_SPECIFIED ? where : null,
    closes: job.deadline ? formatDate(job.deadline) : null,
    summary: job.summary,
  });
  // A page kept out of search indexes has no canonical at all: "noindex" beside a canonical (above all one to
  // another address) gives search engines two contradicting signals.
  if (!isJobIndexable(job, LISTING_SETTINGS.indexJobsWithoutDescription)) {
    return { title, description, robots: { index: false, follow: true }, openGraph: { title, description, url: jobPath(job), type: "article" } };
  }
  // An older copy of a vacancy posted twice (hidden from the lists) points search engines to the newer copy,
  // but only to one that is itself indexable; otherwise this page stays the one to index.
  const newer = await loadNewerCopy(job.id);
  const canonical = jobPath(newer ?? job);
  return { title, description, alternates: { canonical }, openGraph: { title, description, url: canonical, type: "article" } };
}

/** One known detail in the compact strip (a dt/dd pair in its own div, which <dl> allows). */
function Fact({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="text-xs text-slate">{label}</dt>
      <dd className="mt-0.5 text-[0.95rem] text-ink">{children}</dd>
    </div>
  );
}

/** One row of the "At a glance" list: label on the left, value on the right (stacked on narrow phones). */
function GlanceRow({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`grid gap-x-4 gap-y-0.5 py-2.5 min-[420px]:grid-cols-[9.5rem_1fr] ${className}`}>
      <dt className="text-sm text-slate">{label}</dt>
      <dd className="min-w-0 text-[0.95rem] text-ink">{children}</dd>
    </div>
  );
}

/**
 * Required languages, then the others on their own line: those called desirable and those named as
 * alternatives ("German or Italian"), any of which may do (desirable_languages, see
 * detectLanguageRequirements in src/lib/feeds/extract.ts). Null when the source names neither.
 */
function Languages({ job }: { job: JobDetail }) {
  const required = job.languages?.length ? job.languages.join(", ") : null;
  const desirable = job.desirable_languages?.length ? job.desirable_languages.join(", ") : null;
  if (!required && !desirable) return null;
  return (
    <>
      {required}
      {required && desirable ? <br /> : null}
      {desirable ? <span className={required ? "text-sm text-slate" : undefined}>Desirable or one of several: {desirable}</span> : null}
    </>
  );
}

/**
 * "More in Kenya" (or "More in Africa") for a vacancy page without a description whose category has
 * nothing else: other open vacancies in the same country, else the same world region, leaving out
 * this vacancy and those already shown from its organization. Null when there are none.
 */
async function nearbyJobs(job: JobDetail, shown: JobListItem[]): Promise<{ place: string; href: string; jobs: JobListItem[] } | null> {
  const skip = new Set([job.id, ...shown.map((j) => j.id)]);
  const pick = (items: JobListItem[]) => items.filter((j) => !skip.has(j.id)).slice(0, 4);
  const country = countryByCode(job.country_code);
  if (country) {
    const jobs = pick((await searchJobs({ country: [country.slug] }, 8)).items);
    if (jobs.length) return { place: country.name, href: `/locations/${country.slug}`, jobs };
  }
  const region = regionOf(job.country_code);
  if (region) {
    const jobs = pick((await searchJobs({ region: [region.slug] }, 8)).items);
    if (jobs.length) return { place: region.name, href: `/locations/${region.slug}`, jobs };
  }
  return null;
}

/** One known detail of the vacancy, shown as a row (At a glance), a cell (the facts strip) or inline (a thin page's header). */
type Detail = { label: string; node: React.ReactNode };

export default async function JobPage({ params }: Props) {
  const { slug } = await params;
  const job = await loadJob(slug);
  if (!job) notFound();
  const canonical = jobPath(job);
  if (`/jobs/${slug}` !== canonical) permanentRedirect(canonical);
  // A closed vacancy: a short page saying so, with similar open vacancies and an email sign-up (noindex, no job markup).
  if (!isOpen(job)) return <ClosedJobPage job={job} />;

  const description = hasDescription(job);
  const shown = shownDescription(job);
  const empty = { items: [] as JobListItem[], total: 0 };
  const [more, orgJobs, mix, newer, likeThis, cityPages] = await Promise.all([
    moreInCategory(job).catch(() => []),
    // The organization's newest open vacancies (this one included) and how many it has, for "4 other open vacancies at IOM"
    // and, on a page without a description, the cards of up to 3 others.
    job.org_slug ? searchJobs({ org: [job.org_slug] }, 4).catch(() => empty) : Promise.resolve(empty),
    // What the organization usually posts, for pages without a description (src/lib/org-profile.ts).
    !description && job.org_slug ? organizationPostingMix(job.org_slug).catch(() => null) : Promise.resolve(null),
    // The newer, indexable copy when this is an older copy of a vacancy posted twice (its canonical; no job markup here then).
    loadNewerCopy(job.id),
    // The search "Get vacancies like this by email" follows.
    alertSearchFor(job).catch(() => ""),
    // The city pages search engines may index (kept per server for a few minutes: no query on most views).
    indexableCitySlugs(),
  ]);
  // In words, from what the page already has (no query for the organization's name).
  const likeThisLabel = alertSearchLabel(likeThis, job);
  // The duty station's own page (/locations/geneva), linked only when that page is indexable.
  const cityPage = cityPageFor(job.city, job.country_code);
  const cityLink = cityPage && cityPages.has(cityPage.slug) ? cityPage : null;
  const orgOpen = orgJobs.total;
  const orgOthers = orgJobs.items.filter((j) => j.id !== job.id).slice(0, 3);
  // A page without a description and nothing more in its category: other vacancies in the same country, else the same region.
  const nearby = !description && !more.length ? await nearbyJobs(job, orgOthers).catch(() => null) : null;
  // Google's job markup, only for a listed vacancy with the employer's full text (src/lib/job-posting.ts).
  const ld = jobPostingLd(job, { url: absoluteUrl(canonical), open: true, listed: !newer });
  const dl = deadlineLabel(job.deadline);
  const staleNote = mayHaveClosedNote(job);
  // "Closes in 75 days" (the date itself is on the line under it).
  const left = daysUntil(job.deadline);
  const closesIn = left === null || left < 0 ? null : closesLead(left, "page", isLastHours(job.deadline));
  const category = categoryBySlug(job.category);
  const where = locationLabel(job);
  const grade = displayGrade(job);
  const localOnly = isLocalOnly(job);
  const lang = titleLanguage(job.title);
  const dutyCountry = countryByCode(job.country_code)?.name ?? null;
  const publishedPlace = where !== NOT_SPECIFIED ? extraLocation(where, job.location_text) : null;
  const pay = payScaleFor(job);
  const experience = job.min_experience_years != null ? `${job.min_experience_years}+ ${job.min_experience_years === 1 ? "year" : "years"}` : null;
  // "Who can apply" only where we know the usual rule: local-only posts. For any other post we make
  // no general claim (eligibility differs by employer: EU citizenship, member-country nationality,
  // work permits); that advice is part of the one note below instead.
  // National Officer posts: only nationals (as the list badge says); other local posts usually also legal residents.
  const whoCanApply = localOnly ? whoCanApplyLine(job, dutyCountry) : null;
  // The employer's type (its landing page) and what it usually posts, worked out from its listings.
  const typePage = EMPLOYER_TYPE_PAGES.find((p) => p.orgtype === ORG_TYPES.find((t) => t.type === job.org_type)?.value);
  const usually = mix ? usuallyPosts(mix) : null;
  // The site's guides for this kind of vacancy (UN vacancy reading, pay by grade, internships, EPSO...).
  const guides = guidesFor(job);
  const orgRef = orgInText(job.org_name, job.org_short);
  // Where Apply goes, in plain words: "Opens IOM's recruitment system (Oracle)"; the address only for the organization's own site.
  const homepage = applyLinkKind(job.apply_url, job.title) === "homepage";
  const target = applyTarget({ url: job.apply_url, host: job.apply_host, orgName: job.org_name, orgShort: job.org_short, homepage });
  const otherAtOrg = Math.max(0, orgOpen - 1);
  // One Apply link for the whole page (the panel, the phone bar and the copy beside Save and Share):
  // the same address, the same click event, the same wording; only the size differs.
  const applyLink = (className: string) => (
    <ApplyLink href={job.apply_url} jobId={job.id} className={className}>
      {homepage ? <><span className="sm:hidden">Careers site</span><span className="max-sm:hidden">Find it on the careers site</span></> : "Apply"}
      <span className="sr-only"> (opens the employer&apos;s site in a new tab)</span>
      <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
    </ApplyLink>
  );
  const applyButton = applyLink("btn btn-primary w-full gap-2 text-base");
  /**
   * The copy beside Save and Share, at the widths where the page has no Apply bar at the bottom of
   * the screen (`from`): there the main button starts well below the title.
   */
  const applyTop = (from: "max-sm:hidden" | "max-lg:hidden") =>
    applyLink(`btn btn-primary ${from}`);

  /** The closing date in the card colours (red, amber, blue by how soon), the calendar link and the time-zone caveat. */
  const deadlineBlock = job.deadline && left !== null && left >= 0 ? (
    <div>
      <div className={`rounded-[10px] px-4 py-3 ${deadlineTone(left)}`}>
        {/* Said again in the visitor's time zone once the page has loaded (the server counts in UTC). */}
        <p className="text-lg font-bold leading-snug">{closesIn ? <LocalCloses deadline={job.deadline} initial={closesIn} variant="page" /> : null}</p>
        <p className="mt-0.5 text-[0.95rem] leading-snug">{WEEKDAY_LONG.format(new Date(`${job.deadline}T00:00:00Z`))} {formatDate(job.deadline)}</p>
      </div>
      <p className="mt-2.5 text-sm">
        <a href={`/api/calendar/${job.id}`} className="font-medium text-accent underline underline-offset-2" rel="nofollow">Add the closing date to your calendar</a>
      </p>
      <p className="mt-2 text-xs leading-relaxed text-slate">
        Check the time zone in the posting: deadlines are often set in the duty station&apos;s or headquarters&apos; local time.
      </p>
    </div>
  ) : job.deadline ? (
    <p className="rounded-[10px] bg-due-none-bg px-4 py-3 font-semibold text-slate">Closed {formatDate(job.deadline)}</p>
  ) : job.until_filled ? (
    <p className="rounded-[10px] bg-due-none-bg px-4 py-3 text-sm text-slate"><span className="font-semibold">Open until filled.</span> The posting gives no closing date (open until filled, or reviewed on a rolling basis), so apply early.</p>
  ) : (
    <p className="rounded-[10px] bg-due-none-bg px-4 py-3 text-sm text-slate">
      No closing date given.{staleNote ? ` ${staleNote}.` : ""} Check the employer&apos;s page.
    </p>
  );

  /** Where Apply goes, that applying is free, and the guides for this kind of vacancy. */
  const applyNotes = (
    <>
      <p className="mt-3 text-sm leading-snug text-slate">
        {target.text}
        {target.host ? <span className="mt-0.5 block break-all text-xs text-slate">{target.host}</span> : null}
      </p>
      {/* On every open vacancy: job scams target exactly these applicants (fake "UN" offers asking for a processing or visa fee). */}
      <p className="mt-2 text-sm leading-snug text-ink">
        <strong className="font-semibold">Never pay to apply.</strong> Genuine international organizations don&apos;t charge fees at any stage of
        recruitment (application, test, interview or training): treat any request for payment as a scam. {siteConfig.name} never charges a fee to apply either.
      </p>
      {guides.length ? (
        <ul className="mt-2 space-y-1 text-sm">
          {guides.map((g) => (
            <li key={g.href}>
              <Link href={g.href} className="font-medium text-accent underline-offset-2 hover:underline">{g.label}</Link>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  /** "Pay": the same estimate the vacancy's card shows, when there is one, then where the official scales are. */
  const estimate = payEstimate(job);
  const payLink = pay ? (
    pay.family === "UN" && estimate ? (
      <><span title={estimate.basis}>{payEstimateLabel(estimate)}</span>. {estimate.basis.replace(/^Estimate: /, "Worked out from ")}; see the <a href={pay.href} className="text-accent underline" rel="noopener">ICSC scales</a></>
    ) :
    pay.family === "UN" ? (
      <>UN salaries depend on grade and duty station — see the <a href={pay.href} className="text-accent underline" rel="noopener">ICSC scales</a></>
    ) : (
      <>EU salaries by grade — see the <a href={pay.href} className="text-accent underline" rel="noopener">EU pay page</a></>
    )
  ) : null;
  const orgLink = job.org_slug && otherAtOrg > 0 ? (
    <Link href={`/organizations/${job.org_slug}`} className="font-medium text-accent underline-offset-2 hover:underline">
      {otherAtOrg.toLocaleString("en-US")} other open {otherAtOrg === 1 ? "vacancy" : "vacancies"} at {orgRef ?? job.org_name}
    </Link>
  ) : null;

  const typeListing = jobTypePageFor(job.job_type);
  // The known details, in one order for every layout. The closing date is not among them: it has its own box.
  const details = ([
    grade ? { label: "Grade", node: <>{grade} <span className="text-slate">({gradeHint(grade).replace(/^[^:]+:\s*/, "")})</span> <Link href="/grades" className="text-sm text-accent underline">What grades mean</Link></> } : null,
    // Linked to the page of that kind of post (/internships, /consultancies…) where there is one.
    job.job_type ? { label: "Contract type", node: typeListing ? <Link href={typeListing.path} className="text-accent underline">{job.job_type}</Link> : job.job_type } : null,
    experience ? { label: "Experience", node: experience } : null,
    job.languages?.length || job.desirable_languages?.length ? { label: "Languages besides English", node: <Languages job={job} /> } : null,
    whoCanApply && !description ? { label: "Who can apply", node: whoCanApply } : null,
    payLink ? { label: "Pay", node: payLink } : null,
    job.published_at ? { label: "Posted", node: formatDate(job.published_at) } : null,
    category && category.slug !== "other" ? { label: "Category", node: <Link href={`/categories/${category.slug}`} className="text-accent underline">{category.name}</Link> } : null,
    lang ? { label: "Posting language", node: lang.name } : null,
    job.reference ? { label: description ? "Reference" : "Reference number", node: <span className="break-all">{job.reference}</span> } : null,
  ] as (Detail | null)[]).filter((d): d is Detail => d !== null);
  // A page without a description and with three details or fewer: they go in the header, under the title, instead of a short list of their own.
  const thin = !description && details.length <= 3;

  const crumbs = (
    <Breadcrumbs
      back={{ href: "/jobs", label: "Jobs" }}
      backToList
      items={[
        { href: "/", label: "Home" },
        { href: "/jobs", label: "Jobs" },
        ...(job.org_slug ? [{ href: `/organizations/${job.org_slug}`, label: job.org_short ?? job.org_name ?? "Organization" }] : []),
        { href: canonical, label: job.title.length > 48 ? job.title.slice(0, 46) + "…" : job.title },
      ]}
    />
  );
  const tags = job.is_demo || job.is_remote ? (
    <div className="mt-3 flex flex-wrap gap-2">
      {job.is_demo ? <Tag tone="demo">Demo data — not a real vacancy</Tag> : null}
      {job.is_remote ? <Tag tone="remote">Remote / home-based</Tag> : null}
    </div>
  ) : null;
  // Save and Share, with a copy of Apply first where `apply` says so; under them, for a saved vacancy with a
  // closing date ahead, Premium's reminder (non-members only).
  const tools = (apply: React.ReactNode = null) => (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {apply}
        <SaveButton job={{ id: job.id, path: canonical, title: job.title, org: job.org_name }} />
        <ShareButton url={absoluteUrl(canonical)} title={job.title} />
      </div>
      {/* Only while "3 days before it closes" can still happen: a closing date at least 4 days ahead. */}
      {reminderCanCome(left) ? <SaveReminderHint jobId={job.id} /> : null}
    </>
  );
  const place = where !== NOT_SPECIFIED ? (
    <>
      {/* Inline, so the published extra ("with frequent travel to the region") wraps as text on phones. */}
      {/* A remote post's place says what it is: beside "Remote" a bare "Copenhagen" reads as where the work is done. */}
      {job.is_remote && !saysRemote(where) ? "Location in the ad: " : null}
      <Flag code={job.country_code} className="mr-1.5 align-[-0.1em] shadow-[0_0_0_1px_rgba(14,31,61,0.15)]" />
      {where}
      {publishedPlace && !/^\W*(?:remote|home[- ]?based)\W*$/i.test(publishedPlace) ? <span className="text-sm"> ({publishedPlace})</span> : null}
      {cityLink ? (
        <>
          <span aria-hidden="true">{" · "}</span>
          <Link href={`/locations/${cityLink.slug}`} className="whitespace-nowrap text-sm text-accent underline underline-offset-2">All jobs in {cityLink.name}</Link>
        </>
      ) : null}
    </>
  ) : null;
  // "Get vacancies like this by email": the free weekly email's sign-up, following a search made from this vacancy.
  const alertSignup = (className: string) => <JobAlertSignup search={likeThis} label={likeThisLabel} source="job-like-this" className={className} />;
  const updated = <>Listing last updated from our source {formatDate(job.last_seen_at)}.</>;
  // `hideFrom`: the breakpoint from which the page shows Apply in view without it.
  const stickyBar = (hideFrom: "sm:hidden" | "lg:hidden") => (
    <div data-sticky-apply="" className={`sticky bottom-0 z-30 -mx-4 flex items-center gap-3 border-t border-rule bg-paper px-4 py-3 shadow-[0_-2px_8px_rgb(11_31_58/0.08)] ${hideFrom}`}>
      {/* How long is left and the date, as on the cards and in the alert emails ("Closes in 29 days", "19 Jan 2027"). */}
      {dl ? (
        <p className={`shrink-0 text-sm leading-tight ${dl.urgent ? "font-semibold text-signal" : "text-slate"}`}>
          {job.deadline && left !== null && left >= 0 && left <= 60 ? (
            <>
              <LocalCloses deadline={job.deadline} initial={dl.text} variant="page" />
              <span className="block text-xs font-normal">{formatShortDate(job.deadline)}</span>
            </>
          ) : dl.text}
        </p>
      ) : null}
      <div className="min-w-0 flex-1">{applyButton}</div>
    </div>
  );
  const stickyApply = stickyBar("lg:hidden");

  if (!description) {
    // ── No description: one centred column. Header (with the employer type folded into its meta), the
    // key facts, the Apply card, then the employer's other vacancies and more in the category. ──
    const sectionHeading = "text-ink";
    return (
      <>
        {ld ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} /> : null}
        <TrackOnMount event={{ type: "job_view", jobId: job.id }} />

        <div className="brand-band">
          <div className="wrap-text pb-8 pt-7">
            {crumbs}
            <div className="mt-5 flex gap-4">
              <div className="min-w-0">
                <h1 lang={lang?.code} className="text-ink">{job.title}</h1>
                <p className="mt-2 text-lg text-ink">
                  {job.org_slug ? <Link href={`/organizations/${job.org_slug}`} className="text-accent hover:underline">{job.org_name}</Link> : job.org_name ?? null}
                  {typePage ? (
                    <span className="text-[0.95rem] text-slate">
                      <span aria-hidden="true">{" · "}</span>
                      <span className="sr-only">, </span>
                      <Link href={typePage.path} className="text-slate underline decoration-rule underline-offset-2 hover:text-accent">{typePage.singular}</Link>
                    </span>
                  ) : null}
                </p>
                {place ? <p className="mt-1 text-slate">{place}</p> : null}
                {thin && details.length ? (
                  <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[0.95rem]">
                    {details.map((d) => (
                      <div key={d.label} className="flex flex-wrap gap-x-1.5">
                        <dt className="text-slate">{d.label}</dt>
                        <dd className="text-ink">{d.node}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {tags}
                {/* A thin page's Apply card is right under this header, so it needs no copy of the button. */}
                {tools(thin ? null : applyTop("max-sm:hidden"))}
              </div>
            </div>
          </div>
        </div>

        <div className="wrap-text py-8">
          {!thin ? (
            <section aria-labelledby="facts-heading">
              <h2 id="facts-heading" className={sectionHeading}>Key facts</h2>
              <dl className="mt-3 divide-y divide-rule border-y border-rule">
                {details.map((d) => <GlanceRow key={d.label} label={d.label}>{d.node}</GlanceRow>)}
              </dl>
            </section>
          ) : (
            <h2 id="facts-heading" className="sr-only">Vacancy details</h2>
          )}

          <section aria-label="Closing date and how to apply" className={`${thin ? "" : "mt-8"} rounded-xl border border-rule bg-paper p-5`}>
            {deadlineBlock}
            <div className="mt-4">{applyButton}</div>
            {applyNotes}
            <p className="mt-3 text-sm text-slate">
              Full details are on the{" "}
              <a href={job.apply_url} target="_blank" rel="nofollow noopener noreferrer" className="text-accent underline">
                employer&apos;s page<span className="sr-only"> (opens in a new tab)</span>
              </a>
              .
            </p>
            <p className="mt-3 border-t border-rule pt-3 text-xs leading-relaxed text-slate">{updated}</p>
          </section>

          {alertSignup("mt-4")}

          {usually ? (
            <section aria-labelledby="employer-heading" className="mt-8">
              <h2 id="employer-heading" className={sectionHeading}>About {orgRef ?? job.org_name ?? "the employer"}</h2>
              <p className="mt-2 text-[0.95rem] text-ink">
                Usually posts {usually}.
                <span className="block text-xs text-slate">From its listings of the past {Math.round(POSTING_MIX_DAYS / 30)} months</span>
              </p>
            </section>
          ) : null}

          {/* One offer per page: the book on EU institution vacancies, otherwise a partner offer that fits (if any). */}
          {isEuInstitution(job.org_type) ? <EpsoBook className="mt-10" source="job-page" /> : <PartnerCard job={job} source="job-page" className="mt-10" />}

          {orgOthers.length ? (
            <section className="mt-10" aria-labelledby="org-more-heading">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 id="org-more-heading" className={sectionHeading}>More at {orgRef ?? job.org_name}</h2>
                {otherAtOrg > orgOthers.length && job.org_slug ? (
                  <Link href={`/organizations/${job.org_slug}`} className="text-[0.95rem] font-medium text-accent underline-offset-2 hover:underline">
                    All {otherAtOrg.toLocaleString("en-US")} others
                  </Link>
                ) : null}
              </div>
              <div className="mt-3"><JobList jobs={orgOthers} /></div>
            </section>
          ) : null}

          {more.length && category ? (
            <section className="mt-10" aria-labelledby="more-heading">
              <h2 id="more-heading" className={sectionHeading}>More in {category.name}</h2>
              <div className="mt-3"><JobList jobs={more} /></div>
            </section>
          ) : nearby ? (
            <section className="mt-10" aria-labelledby="more-heading">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 id="more-heading" className={sectionHeading}>More in {nearby.place}</h2>
                <Link href={nearby.href} className="text-[0.95rem] font-medium text-accent underline-offset-2 hover:underline">All in {nearby.place}</Link>
              </div>
              <div className="mt-3"><JobList jobs={nearby.jobs} /></div>
            </section>
          ) : null}

          {/* With the Key facts table above it, the Apply card starts below the first screen on phones:
              the closing date and Apply stay at the bottom of the screen there. A thin page has no table,
              so its Apply card is right under the header. */}
          {!thin ? stickyBar("sm:hidden") : null}
        </div>
      </>
    );
  }

  return (
    <>
      {ld ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} /> : null}
      <TrackOnMount event={{ type: "job_view", jobId: job.id }} />

      <div className="brand-band">
        <div className="wrap pb-8 pt-7">
          {crumbs}
          <div className="mt-5 flex gap-4">
            <div className="min-w-0">
              <h1 lang={lang?.code} className="text-ink">{job.title}</h1>
              <p className="mt-2 text-lg text-ink">
                {job.org_slug ? <Link href={`/organizations/${job.org_slug}`} className="text-accent hover:underline">{job.org_name}</Link> : job.org_name ?? null}
              </p>
              {place ? <p className="mt-1 text-slate">{place}</p> : null}
              {tags}
              {tools(applyTop("max-lg:hidden"))}
            </div>
          </div>
        </div>
      </div>

      {/* Three blocks: the vacancy, the Apply panel with the email sign-up, then the related vacancies. On
          phones they follow each other in that order; from lg the panel is the right-hand column beside both. */}
      <div className="wrap grid gap-8 py-8 lg:grid-cols-[1fr_21rem] lg:grid-rows-[auto_1fr] lg:gap-x-12 lg:gap-y-10">
        <div className="min-w-0">
          <section aria-labelledby="facts-heading">
            <h2 id="facts-heading" className="sr-only">Vacancy details</h2>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-rule px-4 py-4 sm:grid-cols-3 sm:px-5">
              {job.deadline ? <Fact label="Closing date" className="lg:hidden">{formatDate(job.deadline)}</Fact> : null}
              {details.map((d) => <Fact key={d.label} label={d.label}>{d.node}</Fact>)}
            </dl>
            {whoCanApply ? (
              <p className="mt-3 rounded-xl bg-mist px-4 py-3 text-[0.95rem] text-ink">
                <span className="font-semibold">Who can apply:</span> {whoCanApply}{" "}
                <Link href="/grades" className="text-accent underline">About grades and contract types</Link>
              </p>
            ) : null}
          </section>

          <section aria-labelledby="desc-heading" className="mt-8">
            <h2 id="desc-heading" className="text-ink">About this vacancy</h2>
            {shown.html ? (
              <div className="prose-job mt-4" dangerouslySetInnerHTML={{ __html: shown.html }} />
            ) : (
              <p className="mt-4 max-w-[68ch] text-[1.0625rem] leading-relaxed text-ink">{job.summary}</p>
            )}
            {/* Only a teaser: said, so a short text doesn't read as all there is. */}
            {shown.full ? null : (
              <p className="mt-4 max-w-[68ch] rounded-xl bg-mist px-4 py-3 text-ink">
                This is a summary. The full description and requirements are {homepage ? "on" : "in the posting on"} <ApplyLink href={job.apply_url} jobId={job.id} className="font-medium text-accent underline underline-offset-2">the employer&apos;s website</ApplyLink>.
              </p>
            )}
          </section>

          <div className="mt-8 rounded-xl border border-rule p-4 lg:hidden">
            {deadlineBlock}
            <div className="mt-4 border-t border-rule pt-1 [&>p:first-child]:mt-3">{applyNotes}</div>
            <p className="mt-3 text-xs text-slate">{updated}</p>
          </div>

          {stickyApply}
        </div>

        {/* Only the Apply card stays in view while the description is read (under the header, on any screen
            height); the email sign-up under it scrolls away with the page. */}
        <aside className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <div className="z-10 hidden rounded-xl border border-rule bg-paper p-5 lg:sticky lg:top-24 lg:block">
            <h2 className="sr-only">Closing date and how to apply</h2>
            {deadlineBlock}
            <div className="mt-4">{applyButton}</div>
            {applyNotes}
            <p className="mt-3 border-t border-rule pt-3 text-xs leading-relaxed text-slate">{updated}</p>
          </div>
          {alertSignup("lg:mt-4")}
        </aside>

        <div className="min-w-0 lg:col-start-1 [&>*:first-child]:mt-0">
          {/* One offer per page: the book on EU institution vacancies, otherwise a partner offer that fits (if any). */}
          {isEuInstitution(job.org_type) ? <EpsoBook className="mt-10" source="job-page" /> : <PartnerCard job={job} source="job-page" className="mt-10" />}

          {/* Two small blocks: more in the category at other organizations, and a link to this organization's other vacancies. */}
          {more.length && category ? (
            <section className="mt-12" aria-labelledby="more-heading">
              <h2 id="more-heading" className="text-ink">More in {category.name}</h2>
              <div className="mt-4"><JobList jobs={more} /></div>
            </section>
          ) : null}
          {orgLink ? <p className={`${more.length ? "mt-4" : "mt-10"} text-[0.95rem]`}>{orgLink}</p> : null}
        </div>

      </div>
    </>
  );
}
