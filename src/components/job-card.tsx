import { Fragment } from "react";
import { EpsoBook, isEuInstitution } from "./epso-book";
import Link from "next/link";
import type { JobListItem } from "@/lib/jobs";
import { countryByCode } from "@/config/countries";
import { displayGrade, gradeHint, localOnlyLabel } from "@/lib/grades";
import { titleLanguage } from "@/lib/title-language";
import { Flag } from "./flag";
import { SaveButton } from "./job-tools";
import { daysUntil, formatShortDate, jobPath, locationLabel, NOT_SPECIFIED } from "@/lib/site";
import { ApplyLink } from "./tracking";
import { applyLinkKind } from "@/lib/apply-link";
import { orgDisplayName } from "@/lib/org-display";
import { payEstimate, payEstimateLabel } from "@/lib/pay-estimate";
import { educationLabel } from "@/lib/education-label";

export function Tag({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "lilac" | "remote" | "signal" | "demo" }) {
  const tones = {
    plain: "bg-tint text-tint-ink",
    lilac: "bg-lilac text-lilac-ink",
    remote: "bg-remote-bg text-remote",
    signal: "bg-signal-bg text-signal",
    demo: "bg-[#eef1f5] text-slate",
  };
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });

/** Days before a closing date when a card turns red: the daily alerts' reminder comes then (CLOSING_SOON_DAYS in email-templates). */
const URGENT_DAYS = 3;

/** A closing date's colours by how many days are left: red within 3 days, amber within two weeks, light blue after. */
export function deadlineTone(daysLeft: number): string {
  return daysLeft <= URGENT_DAYS ? "bg-due-soon-bg text-due-soon-ink" : daysLeft <= 14 ? "bg-due-mid-bg text-due-mid-ink" : "bg-due-later-bg text-ink";
}

/**
 * The closing date in a card's footer: how long is left and the day, in one tinted pill ("Closes in
 * 2 days  Mon 16 Nov"): red within 3 days, amber within two weeks, light blue after; plain grey text
 * when the employer publishes no date. The words carry the same information as the colour. (The
 * job's own page has the link that adds the date to a calendar.)
 */
function DeadlinePill({ deadline }: { deadline: string | null }) {
  const n = daysUntil(deadline);
  if (deadline === null || n === null) {
    // Quiet on purpose: the dated vacancies' closing dates are what should stand out.
    return <p className="text-sm text-slate">No closing date given</p>;
  }
  if (n < 0) return <p className="inline-flex rounded-full bg-due-none-bg px-3 py-1 text-sm font-semibold text-slate">Closed {formatShortDate(deadline)}</p>;
  const lead = n === 0 ? "Closes today" : n === 1 ? "Closes tomorrow" : n <= 60 ? `Closes in ${n} days` : "Closes";
  const day = `${WEEKDAY.format(new Date(`${deadline}T00:00:00Z`))} ${formatShortDate(deadline)}`;
  return (
    <p className={`inline-flex max-w-full flex-wrap items-center gap-x-2 rounded-2xl px-3 py-1 text-sm leading-snug ${deadlineTone(n)}`}>
      <span className="font-semibold">{lead}</span>
      <span className="opacity-90">{day}</span>
    </p>
  );
}

/** "New" for a listing posted in the last 48 hours, "3d ago" up to 30 days, nothing after that. */
export function postedMarker(job: { published_at: Date | null; first_seen_at: Date; deadline?: string | Date | null }, now: number = Date.now()): { text: string; fresh: boolean } | null {
  // Without the employer's posting date, a vacancy that closes within a week was most likely posted
  // long before we found it: no "New" (or "2d ago") that would suggest otherwise.
  if (!job.published_at && job.deadline && new Date(job.deadline).getTime() - now < 7 * 86_400_000) return null;
  const posted = new Date(job.published_at ?? job.first_seen_at).getTime();
  if (Number.isNaN(posted)) return null;
  const hours = (now - posted) / 3_600_000;
  // Closing within 3 days: the closing date is the news, not "New", unless the employer's own posting
  // date says it really went up in the last 48 hours (a short window: both facts matter).
  if (job.deadline && new Date(job.deadline).getTime() - now < 3 * 86_400_000 && !(job.published_at && hours < 48)) return null;
  // New: the green "New" tag, and the day in the grey notes too ("Posted today", "Posted yesterday").
  if (hours < 48) return { text: hours < 24 ? "today" : "yesterday", fresh: true };
  const days = Math.floor(hours / 24);
  return days <= 30 ? { text: `${days}d ago`, fresh: false } : null;
}

/** The same vacancy posted more than once (identical title, organization, place and closing date). */
export function sameVacancyKey(j: Pick<JobListItem, "title" | "org_name" | "country_code" | "city" | "location_text" | "deadline">): string {
  return [j.title.trim().toLowerCase(), j.org_name ?? "", j.country_code ?? "", (j.city ?? j.location_text ?? "").toLowerCase(), j.deadline ?? ""].join("|");
}

/** One card per vacancy: later identical posts are folded into the first, which counts them. */
export function foldSameVacancies<T extends Parameters<typeof sameVacancyKey>[0]>(jobs: T[]): { job: T; posts: number }[] {
  const out = new Map<string, { job: T; posts: number }>();
  for (const j of jobs) {
    const k = sameVacancyKey(j);
    const hit = out.get(k);
    if (hit) hit.posts++;
    else out.set(k, { job: j, posts: 1 });
  }
  return [...out.values()];
}

/** Employer types that grade their posts: a card says "Grade not stated" only for these. */
const GRADED_TYPES = new Set(["UN system", "EU institution"]);
/** Contracts that are not staff posts: no grade to state, and a quieter pill of their own. */
const NON_STAFF = new Set(["Consultancy", "Internship", "Traineeship", "Fellowship", "Volunteer"]);
/** A place that is itself remote ("Home Based", "Remote"). */
const REMOTE_PLACE = /\b(?:remote|home[- ]?based|telecommut\w*)\b/i;
/** A place that is nothing but remote ("Home Based", "Remote / home-based"): no place pill then. A place with a
 *  remote note ("Juba (home-based possible)") keeps its place pill beside the remote one. */
const ONLY_REMOTE = /^\s*(?:remote|home[- ]?based|telecommut\w*|teleworking)(?:\s*[/,-]\s*(?:remote|home[- ]?based))?\s*$/i;

/** Long official country names shortened for a pill ("Democratic Republic of the Congo" → "DR Congo"). */
const SHORT_COUNTRIES: [RegExp, string][] = [
  [/Democratic Republic of the Congo/g, "DR Congo"], [/Central African Republic/g, "CAR"], [/United Republic of Tanzania/g, "Tanzania"],
  [/Bolivarian Republic of Venezuela/g, "Venezuela"], [/Venezuela \(Bolivarian Republic of\)/g, "Venezuela"], [/Republic of Korea/g, "South Korea"],
  [/Democratic People's Republic of Korea/g, "North Korea"], [/Lao People's Democratic Republic/g, "Laos"], [/Syrian Arab Republic/g, "Syria"],
  [/Iran \(Islamic Republic of\)/g, "Iran"], [/Republic of Moldova/g, "Moldova"], [/Plurinational State of Bolivia|Bolivia \(Plurinational State of\)/g, "Bolivia"],
  [/United Kingdom of Great Britain and Northern Ireland/g, "United Kingdom"], [/United States of America/g, "United States"], [/Occupied Palestinian Territory/g, "Palestine"],
];
const shortCountries = (s: string) => SHORT_COUNTRIES.reduce((t, [re, short]) => t.replace(re, short), s);

const GlobeIcon = () => (
  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-slate" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M1.8 8h12.4M8 1.8c1.8 2 1.8 10.4 0 12.4M8 1.8c-1.8 2-1.8 10.4 0 12.4" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
);
const LanguageIcon = () => (
  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg>
);
const PayIcon = () => (
  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true"><rect x="1.8" y="4" width="12.4" height="8" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.3" /><circle cx="8" cy="8" r="1.7" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
);
const HomeIcon = () => (
  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true"><path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
);
const PinIcon = () => (
  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true"><path d="M8 14.5s4.8-4.6 4.8-8.1A4.8 4.8 0 0 0 3.2 6.4c0 3.5 4.8 8.1 4.8 8.1z" fill="none" stroke="currentColor" strokeWidth="1.3" /><circle cx="8" cy="6.4" r="1.6" fill="currentColor" /></svg>
);

/** "Data Analyst (P-3)" when the grade is shown beside it: "Data Analyst". */
function titleWithoutGrade(title: string, grade: string | null, local = false): string {
  // "(Local Post for Nationals of Armenia)" when the card already says so in a pill; a doubled ")" goes too.
  if (local) {
    let t = title.replace(/\s*\((?:local post[^()]*|open to nationals[^()]*|nationals of [^()]*only)\)+\s*$/i, "");
    // A stray extra ")" left at the end ("…Armenia))") goes, but only when the brackets don't balance.
    if ((t.match(/\)/g)?.length ?? 0) > (t.match(/\(/g)?.length ?? 0)) t = t.replace(/\)\s*$/, "");
    if (t.length >= 3) title = t;
  }
  if (!grade) return title;
  const t = title.replace(/\s*\((?:P|D|G|GS|NO|NOA|NOB|NOC|NOD|FS|NPSA|IPSA|SB|ICS|LICA|IICA)(?:-?[0-9A-E]{1,2})?\)\s*$/i, "");
  return t.length >= 3 ? t : title;
}

/**
 * One vacancy as a card, in one column: the employer (in full, with its abbreviation) and "New";
 * the title; the facts applicants check first as pills (place, grade, who may apply) with required
 * languages as their own kind of pill; contract and experience as pills too, then posts and posting date as small grey text; then a footer with the
 * closing date and Apply. The bookmark sits in the top-right corner. The whole card is the link to
 * the vacancy's page (its accessible name is the title); the bookmark, the calendar link and Apply
 * (straight to the employer's vacancy) sit above it. Chosen by a three-user panel over three other
 * layouts (calmer, quicker to scan for eligibility).
 */
export function JobCard({ job, headingLevel = 3, posts = 1, showNew = true }: { job: JobListItem; headingLevel?: 2 | 3; posts?: number; /** Off when the list is sorted newest first, where every first card would say it. */ showNew?: boolean }) {
  const H = `h${headingLevel}` as "h2" | "h3";
  const href = jobPath(job);
  const lang = titleLanguage(job.title);
  const grade = displayGrade(job);
  const where = locationLabel(job);
  // "Nationals of Kenya only" for National Officer posts, "Local post · Kenya" for other local posts (localOnlyLabel).
  const localLabel = localOnlyLabel(job, countryByCode(job.country_code)?.name);
  const posted = postedMarker(job);
  const title = titleWithoutGrade(job.title, grade, Boolean(localLabel));
  // Remote shown one way everywhere: its own green pill first, whether the feed flagged it or the place says so.
  const remote = Boolean(job.is_remote) || REMOTE_PLACE.test(where);
  const place = where !== NOT_SPECIFIED && !ONLY_REMOTE.test(where) && where !== "Remote" ? where : null;
  const isNew = Boolean(posted?.fresh) && showNew;
  // One kind of pill, white with a firm outline, for every fact that can decide whether to apply (place, grade, pay,
  // who may apply, languages, contract, experience); background (posts, posting date) is plain grey text after them.
  // Facts the listing doesn't give get a dashed outline, so each card shows the same row in the same order.
  const pill = "inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs leading-5 [&>span]:truncate";
  const primary = `${pill} border-[#9fb4cc] bg-paper font-medium text-ink`;
  const missing = `${pill} border-dashed border-[#9fb4cc] text-slate`;
  const pay = payEstimate(job);
  // Required languages besides English (two at most): their own kind of pill, easy to spot.
  const languages = (job.languages ?? []).slice(0, 2);
  // Experience after the others; education too, on wider screens (phones keep the card short).
  const education = educationLabel(job.min_education);
  const experience = job.min_experience_years ? `${job.min_experience_years}+ years experience` : null;
  // Background only, as small grey text at the end of the row: number of posts, when it was posted ("New" says it already).
  const notes = [posts > 1 ? `${posts} posts` : null, posted && !(posted.fresh && isNew) ? `Posted ${posted.text}` : null].filter(Boolean).join(" · ");
  // Grey, unlike every other pill: the other tints already mean "New" and a later closing date.
  const contractTone = job.job_type && NON_STAFF.has(job.job_type) ? `${pill} border-[#d5dbe3] bg-mist font-medium text-ink` : primary;
  return (
    <article className="group relative rounded-xl border border-[#d3e0ee] bg-paper px-4 py-3 shadow-[0_1px_3px_rgba(11,31,58,0.08)] transition-[border-color,box-shadow] duration-150 hover:border-sky-rule hover:shadow-[0_4px_14px_rgba(11,99,206,0.10)]">
      <span className="absolute right-2.5 top-2.5">
        <SaveButton compact job={{ id: job.id, path: href, title: job.title, org: job.org_name }} />
      </span>
      <div className="flex min-w-0 flex-col gap-1.5 pr-12">
        <p className="flex min-h-[1.5rem] items-center gap-x-2 text-sm leading-snug [&>*:not(:first-child)]:shrink-0">
          {/* No employer name when the source gives none (the listing on the employer's site has it): nothing guessed here. */}
          {/* In full with the abbreviation ("United Nations Environment Programme (UNEP)"), on two lines at most. */}
          {/* Phones: the short name when there is one ("UNESCO"), so the line fits; the full name from small tablets up. */}
          {job.org_name ? (
            <span className="min-w-0 line-clamp-2 font-semibold text-slate">
              {job.org_short && job.org_short !== job.org_name ? <><span className="sm:hidden" title={job.org_name}>{job.org_short}</span><span className="max-sm:hidden">{orgDisplayName(job.org_name, job.org_short)}</span></> : orgDisplayName(job.org_name, job.org_short)}
            </span>
          ) : null}
          {isNew ? <span className="rounded-full bg-tint px-2.5 py-0.5 text-xs font-bold leading-5 text-accent">New</span> : null}
          {job.is_demo ? <Tag tone="demo">Demo data</Tag> : null}
        </p>
        <H className="font-sans text-[1.1rem] font-bold leading-snug tracking-normal text-ink">
          {/* At most two lines in a list; the full title is on the job page (and in the tooltip). */}
          <Link href={href} lang={lang?.code} title={job.title} className="line-clamp-3 sm:line-clamp-2 transition-colors duration-150 after:absolute after:inset-0 after:rounded-xl group-hover:text-accent focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent">
            {title}
          </Link>
        </H>
      </div>
      <ul className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm">
        {/* Always in this order: remote, place, grade with contract, pay, who may apply, languages. */}
        {remote ? <li className={`${pill} border-transparent bg-remote-bg font-semibold text-remote`}><HomeIcon /><span>Remote / home-based</span></li> : null}
        {place ? <li className={primary}><Flag code={job.country_code} /><span>{shortCountries(place)}</span></li>
          : remote ? null : <li className={missing}>Duty station not stated</li>}
        {/* The grade is the first thing most applicants check, so it stands out from the other details. Employers
            without a grade system (NGOs, development banks) and consultancies have no grade to state, so no placeholder for them. */}
        {grade ? <li className={`${primary} font-semibold`} title={gradeHint(grade)}>{grade}<span className="sr-only"> ({gradeHint(grade).replace(/^[^:]+:\s*/, "")})</span></li>
          : GRADED_TYPES.has(job.org_type ?? "") && !NON_STAFF.has(job.job_type ?? "") ? <li className={missing}>Grade not stated</li> : null}
        {/* The contract right beside the grade ("P-4 · Fixed-term"); consultancies, internships and volunteer posts in a quieter tone. */}
        {job.job_type ? <li className={contractTone}>{job.job_type}</li> : null}
        {/* What the grade pays here, worked out from the UN scales (src/lib/pay-estimate.ts); the tooltip says how. */}
        {pay ? <li className={primary} title={pay.basis}><PayIcon /><span>{payEstimateLabel(pay)}</span></li> : null}
        {/* Who may apply: local posts (usually nationals only) or internationally recruited grades (Professional,
            Director, Field Service). White with an icon: red, amber and blue belong to the closing date. */}
        {localLabel ? <li className={primary}><PinIcon /><span>{shortCountries(localLabel)}</span></li>
          : job.grade && /^(P|D|FS)-/.test(job.grade) ? <li className={primary}><GlobeIcon />International post</li> : null}
        {/* Languages: a posting in another language, then the languages it requires besides English. */}
        {lang && !languages.includes(lang.name) ? <li className={primary}><LanguageIcon /><span>Ad in {lang.name}</span></li> : null}
        {/* Named in the posting: often "any two UN languages", so not called "required" here. */}
        {languages.map((l) => <li key={l} className={primary} title={`The posting asks for ${l}`}><LanguageIcon /><span>{l} language</span></li>)}
        {education ? <li className={`${primary} max-sm:hidden`}>{education}</li> : null}
        {experience ? <li className={primary}>{experience}</li> : null}
        {notes ? <li className="px-1 text-xs leading-5 text-slate">{notes}</li> : null}
      </ul>
      {/* Date and Apply share one row on every width: the date's day moves under "Closes in…" when space is short. */}
      <div className="mt-2 flex items-center justify-between gap-3 border-t border-rule pt-2 [&>p]:min-w-0">
        <DeadlinePill deadline={job.deadline} />
        {/* Straight to the employer's vacancy, above the card's link (relative z-10). A careers home page says so. */}
        {job.apply_url ? (
          <ApplyLink
            href={job.apply_url}
            jobId={job.id}
            source="card"
            className="group/apply relative z-10 ml-auto inline-flex min-h-10 shrink-0 sm:min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] bg-brand px-4 text-[0.95rem] font-bold text-white hover:bg-accent active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {applyLinkKind(job.apply_url, job.title) === "homepage" ? "Careers site" : "Apply"}
            <span className="sr-only">: {job.title}{job.org_name ? `, ${job.org_name}` : ""} (opens the employer&apos;s site in a new tab)</span>
            <svg viewBox="0 0 16 16" className="h-3 w-3 transition-transform duration-150 motion-safe:group-hover/apply:-translate-y-px motion-safe:group-hover/apply:translate-x-px" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
          </ApplyLink>
        ) : null}
      </div>
    </article>
  );
}

/** A list of cards, one per vacancy (identical posts folded into one). `mobileLimit`: how many show on phones. */
/** `phoneExtra`: shown on phones only, after the first `after` cards (the search results' alert button, so the first cards come first). */
/**
 * `firstPage`: a keyword search's first page, where a list that has no title match at all says so
 * at the top. A search's results whose titles hold the words come first (searchJobs); the first one
 * that only mentions them in its description gets a line above it.
 */
export function JobList({ jobs, headingLevel = 3, mobileLimit, phoneExtra, firstPage = true, bookSource, promo, showNew = true }: { jobs: JobListItem[]; headingLevel?: 2 | 3; /** Off when sorted newest first. */ showNew?: boolean; mobileLimit?: number; phoneExtra?: { after: number; node: React.ReactNode }; firstPage?: boolean; /** Our EPSO book, once, right after the first EU institution's vacancy (where it is relevant). */ bookSource?: string; /** One card after this many vacancies (the Premium card), never right next to the book. */ promo?: { after: number; node: React.ReactNode } }) {
  const folded = foldSameVacancies(jobs);
  const bookAfter = bookSource ? folded.findIndex(({ job }) => isEuInstitution(job.org_type)) : -1;
  let promoAfter = promo && folded.length > promo.after ? promo.after - 1 : -1;
  if (promoAfter >= 0 && bookAfter >= 0 && Math.abs(promoAfter - bookAfter) <= 2) promoAfter = bookAfter + 3 < folded.length - 1 ? bookAfter + 3 : -1;
  const extraAt = phoneExtra ? Math.min(phoneExtra.after, folded.length) : -1;
  const mentionAt = folded.findIndex(({ job }) => job.title_match === false);
  const mentionLine = mentionAt > 0 || (mentionAt === 0 && firstPage);
  return (
    <ul className="grid gap-2.5">
      {folded.map(({ job: j, posts }, i) => (
        <Fragment key={j.id}>
          {i === mentionAt && mentionLine ? (
            <li className="mt-2 flex items-start gap-2 rounded-lg bg-mist px-3 py-2 text-[0.9rem] text-slate" data-mentioned-only>
              <svg viewBox="0 0 16 16" className="mt-[3px] h-4 w-4 shrink-0 text-accent" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M8 7v4M8 4.8v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
              <span>{i === 0 ? (folded.length === 1 ? "Your words aren't in its title: this vacancy mentions them in the description" : "No title holds your words: these vacancies mention them in the description") : "Also mentioned in the description"}</span>
            </li>
          ) : null}
          {i === extraAt ? <li className="sm:hidden">{phoneExtra!.node}</li> : null}
          <li className={mobileLimit !== undefined && i >= mobileLimit ? "max-sm:hidden" : undefined}>
            <JobCard job={j} headingLevel={headingLevel} posts={posts} showNew={showNew} />
          </li>
          {i === promoAfter ? <li className={mobileLimit !== undefined && i >= mobileLimit ? "max-sm:hidden" : undefined}>{promo!.node}</li> : null}
          {i === bookAfter ? <li className={mobileLimit !== undefined && i >= mobileLimit ? "max-sm:hidden" : undefined}><EpsoBook compact source={bookSource!} /></li> : null}
        </Fragment>
      ))}
      {extraAt === folded.length && extraAt >= 0 ? <li className="sm:hidden">{phoneExtra!.node}</li> : null}
    </ul>
  );
}
