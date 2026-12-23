import { LocalCloses } from "./local-closes";
import { closesLead } from "@/lib/deadline-words";
import { Fragment } from "react";
import { EpsoBook, isEuInstitution } from "./epso-book";
import { PartnerRow } from "./partner-card";
import { PARTNERS } from "@/lib/partners";
import Link from "next/link";
import type { JobListItem } from "@/lib/jobs";
import { sameVacancyKey } from "@/lib/vacancy-key";
import { countryByCode } from "@/config/countries";
import { displayGrade, gradeHint, localOnlyLabel } from "@/lib/grades";
import { titleLanguage } from "@/lib/title-language";
import { Flag } from "./flag";
import { OrgLogo } from "./org-logo";
import { SaveButton } from "./job-tools";
import { daysUntil, formatShortDate, isLastHours, jobPath, locationLabel, NOT_SPECIFIED, saysRemote } from "@/lib/site";
import { ApplyLink } from "./tracking";
import { applyLinkKind } from "@/lib/apply-link";
import { orgDisplayName } from "@/lib/org-display";
import { payEstimate, payEstimateLabel } from "@/lib/pay-estimate";
import { educationLabel } from "@/lib/education-label";
import { mayHaveClosedNote } from "@/lib/until-filled";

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
 * The closing date in a card's footer: how long is left and the day, in one tinted pill on one line ("Closes in
 * 2 days  Mon 16 Nov"; phones leave out the weekday): red within 3 days, amber within two weeks, light blue after; plain grey text
 * when the employer publishes no date. The words carry the same information as the colour. (The
 * job's own page has the link that adds the date to a calendar.)
 */
function DeadlinePill({ deadline, untilFilled }: { deadline: string | null; untilFilled?: boolean | null }) {
  const n = daysUntil(deadline);
  // No date because applications are taken until the post is filled: said so, as quietly.
  if ((deadline === null || n === null) && untilFilled) return <p className="text-xs text-slate sm:text-sm">Open until filled</p>;
  if (deadline === null || n === null) {
    // Quiet on purpose: the dated vacancies' closing dates are what should stand out.
    return <p className="text-xs text-slate sm:text-sm">No closing date given</p>;
  }
  if (n < 0) return <p className="inline-flex rounded-full bg-due-none-bg px-3 py-1 text-sm font-semibold text-slate">Closed {formatShortDate(deadline)}</p>;
  const lead = closesLead(n, "card", isLastHours(deadline));
  // One line: phones leave out the weekday ("Closes in 2 days  16 Nov"), so it fits beside Apply. Only on the narrowest
  // phones beside the longer "Careers site" button does the day move under it, rather than being cut off.
  return (
    <p className={`inline-flex max-w-full flex-wrap items-center gap-x-1.5 rounded-2xl px-2.5 py-1 text-xs leading-snug sm:gap-x-2 sm:px-3 sm:text-sm ${deadlineTone(n)}`}>
      {/* Said again in the visitor's time zone once the page has loaded (the server counts in UTC). */}
      <span className="whitespace-nowrap font-semibold"><LocalCloses deadline={deadline} initial={lead} variant="card" /></span>
      <span className="whitespace-nowrap opacity-90"><span className="max-sm:hidden">{WEEKDAY.format(new Date(`${deadline}T00:00:00Z`))} </span>{formatShortDate(deadline)}</span>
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

export { sameVacancyKey };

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

const HomeIcon = () => (
  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true"><path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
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

/** One detail in a card's quiet line of facts; `title` is its tooltip (how a pay estimate was worked out). */
export type CardFact = { key: string; text: string; title?: string };

/**
 * A card's secondary details, in reading order, for the one quiet line under its pills: the pay estimate, who
 * may apply, the languages, experience, education, how many identical posts, and when it was posted. Place,
 * grade and contract are the card's pills; the closing date has its own coloured line. Nothing is dropped:
 * a detail the pills used to show is here in words.
 */
export function cardFacts(
  job: Pick<JobListItem, "title" | "grade" | "languages" | "min_experience_years" | "min_education" | "published_at" | "first_seen_at" | "deadline"> & Parameters<typeof payEstimate>[0] & Parameters<typeof localOnlyLabel>[0],
  opts: { posts?: number; isNew?: boolean; countryName?: string; now?: number; /** A remote post's place, when the ad names one. */ adPlace?: string | null } = {},
): CardFact[] {
  const facts: CardFact[] = [];
  // A remote post's place reads as "you must be there" when it stands beside "Remote" as a label of its own, so it is said here for what it is.
  if (opts.adPlace) facts.push({ key: "ad-place", text: `Location in the ad: ${shortCountries(opts.adPlace)}`, title: "Remote work can still be tied to a country: check the posting" });
  // What the grade pays here, worked out from the UN scales (src/lib/pay-estimate.ts); the tooltip says how.
  const pay = payEstimate(job);
  if (pay) facts.push({ key: "pay", text: payEstimateLabel(pay), title: pay.basis });
  // Who may apply: local posts (usually nationals only) or internationally recruited grades (Professional, Director, Field Service).
  const localLabel = localOnlyLabel(job, opts.countryName);
  if (localLabel) facts.push({ key: "who", text: shortCountries(localLabel) });
  else if (job.grade && /^(P|D|FS)-/.test(job.grade)) facts.push({ key: "who", text: "International post" });
  // Languages: a posting in another language, then the languages it names besides English (two at most).
  // Named in the posting: often "any two UN languages", so not called "required" here.
  const lang = titleLanguage(job.title);
  const languages = (job.languages ?? []).slice(0, 2);
  if (lang && !languages.includes(lang.name)) facts.push({ key: "ad-language", text: `Ad in ${lang.name}` });
  if (languages.length) facts.push({ key: "languages", text: `${languages.length > 1 ? "Languages" : "Language"}: ${languages.join(", ")}`, title: `The posting asks for ${languages.join(" and ")}` });
  if (job.min_experience_years) facts.push({ key: "experience", text: `${job.min_experience_years}+ years experience` });
  const education = educationLabel(job.min_education);
  if (education) facts.push({ key: "education", text: education });
  if ((opts.posts ?? 1) > 1) facts.push({ key: "posts", text: `${opts.posts} posts` });
  // When it was posted is in the card's footer, beside the closing date (JobCard).
  return facts;
}

/**
 * One vacancy as a card: the employer's logo on the left; the employer (in full, with its abbreviation) and "New"; the title;
 * then the two facts applicants check first as pills (the place, and the grade with its contract), with a
 * green pill for remote work; everything else (pay estimate, who may apply, languages, experience, education,
 * posting date) as one quiet line of small grey text; then a footer with the closing date in its colour and an
 * outlined Apply button (the solid one is on the vacancy's own page, so a list of cards isn't a column of blue
 * buttons that outweighs the titles). The bookmark sits in the top-right corner. The whole card is the link to
 * the vacancy's page (its accessible name is the title); the bookmark and Apply (straight to the employer's
 * vacancy) sit above it.
 */
export function JobCard({ job, headingLevel = 3, posts = 1, showNew = true }: { job: JobListItem; headingLevel?: 2 | 3; posts?: number; /** Off when the list is sorted newest first, where every first card would say it. */ showNew?: boolean }) {
  const H = `h${headingLevel}` as "h2" | "h3";
  const href = jobPath(job);
  const lang = titleLanguage(job.title);
  const grade = displayGrade(job);
  const where = locationLabel(job);
  const countryName = countryByCode(job.country_code)?.name;
  // "Nationals of Kenya only" for National Officer posts, "Local post · Kenya" for other local posts (localOnlyLabel).
  const localLabel = localOnlyLabel(job, countryName);
  const posted = postedMarker(job);
  const staleNote = mayHaveClosedNote(job);
  const title = titleWithoutGrade(job.title, grade, Boolean(localLabel));
  // Remote shown one way everywhere: its own green pill first, whether the feed flagged it or the place says so.
  const remote = Boolean(job.is_remote) || saysRemote(where);
  const place = where !== NOT_SPECIFIED && !ONLY_REMOTE.test(where) && where !== "Remote" ? where : null;
  const isNew = Boolean(posted?.fresh) && showNew;
  // The place and the grade with its contract as labels: filled, square-cornered and without an outline, so they read
  // as facts and not as filter chips to click (outlined round pills are what the filters in use look like; the card
  // itself is the link). A fact the listing doesn't give is said in grey words, so each card shows the same row in the same order.
  const pill = "inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs leading-5 sm:gap-1.5 sm:px-2 [&>span]:truncate";
  const primary = `${pill} bg-[#edf1f6] font-medium text-ink`;
  const missing = `${pill} px-0 text-slate sm:px-0`;
  // Remote, and the ad names a place: in the quiet line, not as a second place label (cardFacts). A place whose own words
  // say remote ("Juba (home-based possible)") explains itself and keeps its label.
  const adPlace = remote && place && !saysRemote(place) ? place : null;
  const facts = cardFacts(job, { posts, isNew, countryName, adPlace });
  // Consultancies, internships and volunteer posts in a quieter grey pill: the other tints already mean "New" and a later closing date.
  const nonStaff = Boolean(job.job_type && NON_STAFF.has(job.job_type));
  const gradeMissing = !grade && GRADED_TYPES.has(job.org_type ?? "") && !nonStaff;
  // Phones leave education out of the line (it is on the vacancy's page), as they did when it was a pill, to keep cards short.
  const phoneHidden = (f: CardFact) => f.key === "education";
  return (
    <article className="group relative rounded-xl border border-[#d3e0ee] bg-paper px-4 py-3 shadow-[0_1px_3px_rgba(11,31,58,0.08)] transition-[border-color,box-shadow] duration-150 hover:border-sky-rule hover:shadow-[0_4px_14px_rgba(11,99,206,0.10)]">
      <span className="absolute right-2.5 top-2.5">
        <SaveButton compact job={{ id: job.id, path: href, title: job.title, org: job.org_name }} />
      </span>
      {/* The employer's logo (or its initials) on the left; the employer, the title and, from small tablets up, the labels beside it. */}
      <div className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:grid-rows-[auto_1fr] sm:gap-x-4">
      {/* Beside all three lines from small tablets up, so a large logo makes no card taller. */}
      <OrgLogo logo={job.org_logo} name={job.org_name} short={job.org_short} className="mt-0.5 sm:row-span-2" />
      <div className="flex min-w-0 flex-col gap-1 pr-10">
        <p className="flex min-h-[1.5rem] items-center gap-x-2 text-sm leading-snug [&>*:not(:first-child)]:shrink-0">
          {/* No employer name when the source gives none (the listing on the employer's site has it): nothing guessed here. */}
          {/* In full with the abbreviation ("United Nations Environment Programme (UNEP)"), on two lines at most. */}
          {/* Phones: the short name when there is one ("UNESCO"), so the line fits; the full name from small tablets up. */}
          {job.org_name ? (
            <span className="min-w-0 line-clamp-2 font-semibold text-slate">
              {job.org_short && job.org_short !== job.org_name ? <><span className="sm:hidden" title={job.org_name}>{job.org_short}</span><span className="max-sm:hidden">{orgDisplayName(job.org_name, job.org_short)}</span></> : orgDisplayName(job.org_name, job.org_short)}
            </span>
          ) : <span className="text-slate">Employer not named</span>}
          {isNew ? <span className="rounded-full bg-tint px-2.5 py-0.5 text-xs font-bold leading-5 text-accent">New</span> : null}
          {job.is_demo ? <Tag tone="demo">Demo data</Tag> : null}
        </p>
        <H className="font-sans text-[1.1rem] font-bold leading-snug tracking-normal text-ink">
          {/* At most two lines in a list; the full title is on the job page (and in the tooltip). */}
          <Link prefetch={false} href={href} lang={lang?.code} title={job.title} className="line-clamp-3 sm:line-clamp-2 transition-colors duration-150 after:absolute after:inset-0 after:rounded-xl group-hover:text-accent focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent">
            {title}
          </Link>
        </H>
      </div>
      {/* The pills, then the quiet line: beside them when it is short ("Posted today"), under them when it is long. */}
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 max-sm:col-span-2 sm:col-start-2">
        {/* The pills share a line while both fit in full; when one would be cut ("Maputo, Mo…"), it wraps to the next line instead. */}
        <ul data-card-pills="" className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {/* Always in this order: remote, place, grade with contract. */}
          {remote ? <li className={`${pill} bg-remote-bg font-semibold text-remote`}><HomeIcon /><span>Remote / home-based</span></li> : null}
          {place && !adPlace ? <li className={`${primary} min-w-0 shrink-[1000]`} title={shortCountries(place)}><Flag code={job.country_code} /><span>{shortCountries(place)}</span></li>
            : remote ? null : <li className={missing}><span>Duty station not stated</span></li>}
          {/* The grade is the first thing most applicants check, with the contract beside it in the same pill ("P-4 · Fixed-term").
              Employers without a grade system (NGOs, development banks) and consultancies have no grade to state, so no placeholder for them. */}
          {grade ? (
            <li className={`${primary} min-w-0`}>
              <span className="font-semibold" title={gradeHint(grade)}>{grade}<span className="sr-only"> ({gradeHint(grade).replace(/^[^:]+:\s*/, "")})</span></span>
              {job.job_type ? <><span aria-hidden="true" className="text-slate">·</span><span>{job.job_type}</span></> : null}
            </li>
          ) : (
            <>
              {gradeMissing ? <li className={`${missing} min-w-0`}><span>Grade not stated</span></li> : null}
              {job.job_type ? <li className={`min-w-0 ${nonStaff ? `${pill} bg-[#f5f7fa] font-medium text-slate` : primary}`}><span>{job.job_type}</span></li> : null}
            </>
          )}
        </ul>
        {/* Everything else in words, small and grey, with a dot between. The dot stays with the fact before it
            (a non-breaking space), so a line never starts with one. */}
        {facts.length ? (
          <ul data-card-facts="" className="min-w-0 text-xs leading-5 text-slate">
            {facts.map((f, i) => (
              <li key={f.key} title={f.title} className={phoneHidden(f) ? "inline max-sm:hidden" : "inline"}>
                {f.text}
                {/* No dot left hanging on phones when only hidden facts follow. */}
                {i < facts.length - 1 ? <span aria-hidden="true" className={facts.slice(i + 1).every(phoneHidden) ? "max-sm:hidden" : undefined}>{"\u00A0· "}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      </div>
      {/* Date and Apply share one row on every width. */}
      <div className="mt-2 flex items-center justify-between gap-3 border-t border-rule pt-2 [&>p]:min-w-0">
        {/* The two dates together: when it closes, then (quietly) when it was posted, unless "New" says so. */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <DeadlinePill deadline={job.deadline} untilFilled={job.until_filled} />
          {posted && !isNew ? <span className="text-xs leading-5 text-slate sm:text-sm">Posted {posted.text}</span> : null}
          {!posted && staleNote ? <span className="text-xs leading-5 text-slate sm:text-sm">{staleNote}</span> : null}
        </div>
        {/* Straight to the employer's vacancy, above the card's link (relative z-10). A careers home page says so. */}
        {/* Outlined, 36px: on touch screens the area that takes the tap is 44px tall (the ::before). */}
        {job.apply_url ? (
          <ApplyLink
            href={job.apply_url}
            jobId={job.id}
            source="card"
            className="btn btn-sm btn-outline group/apply relative z-10 ml-auto shrink-0 whitespace-nowrap before:absolute before:-inset-x-1 before:-inset-y-1 before:content-['']"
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
export function JobList({ jobs, headingLevel = 3, mobileLimit, phoneExtra, firstPage = true, bookSource, partnerSource, promo, showNew = true }: { jobs: JobListItem[]; headingLevel?: 2 | 3; /** Off when sorted newest first. */ showNew?: boolean; mobileLimit?: number; phoneExtra?: { after: number; node: React.ReactNode }; firstPage?: boolean; /** Our EPSO book, once per page: right after the first EU institution's vacancy, otherwise after the 8th (lists of 4 or more). */ bookSource?: string; /** Partner offers (src/lib/partners.ts), each at most once per page, right after a vacancy it fits, at least 3 rows from the book, the Premium card and each other. */ partnerSource?: string; /** One card after this many vacancies (the Premium card), never right next to the book. */ promo?: { after: number; node: React.ReactNode } }) {
  const folded = foldSameVacancies(jobs);
  // Right after the first EU institution's vacancy; with none on the page, after the 8th result (or the last of a list
  // of at least 4: a short, unrelated list isn't padded with it).
  const firstEu = bookSource ? folded.findIndex(({ job }) => isEuInstitution(job.org_type)) : -1;
  const bookAfter = !bookSource ? -1 : firstEu >= 0 ? firstEu : folded.length >= 4 ? Math.min(7, folded.length - 1) : -1;
  let promoAfter = promo && folded.length > promo.after ? promo.after - 1 : -1;
  if (promoAfter >= 0 && bookAfter >= 0 && Math.abs(promoAfter - bookAfter) <= 2) promoAfter = bookAfter + 3 < folded.length - 1 ? bookAfter + 3 : -1;
  // Partner rows: each partner at most once per page, right after the first vacancy from the 3rd on that it fits (both fit
  // posts abroad and remote work: src/lib/partners.ts), each row at least 3 vacancies from the book, the Premium card and
  // the other partner's row.
  const partnerRows = new Map<number, string>();
  if (partnerSource && folded.length >= 5) {
    const taken = [bookAfter, promoAfter];
    for (const p of PARTNERS) {
      const at = folded.findIndex(({ job }, i) => i >= 2 && taken.every((k) => k < 0 || Math.abs(i - k) > 2) && p.fits(job));
      if (at >= 0) { partnerRows.set(at, p.id); taken.push(at); }
    }
  }
  const extraAt = phoneExtra ? Math.min(phoneExtra.after, folded.length) : -1;
  const mentionAt = folded.findIndex(({ job }) => job.title_match === false);
  const mentionLine = mentionAt > 0 || (mentionAt === 0 && firstPage);
  return (
    // grid-cols-1 (minmax(0, 1fr)): a card's one-line parts (two pills, the date beside Apply) can never widen the column past the screen.
    <ul className="grid grid-cols-1 gap-2.5">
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
          {i === bookAfter ? <li className={mobileLimit !== undefined && i >= mobileLimit ? "max-sm:hidden" : undefined}><EpsoBook compact quiet source={bookSource!} /></li> : null}
          {partnerRows.has(i) ? <li className={mobileLimit !== undefined && i >= mobileLimit ? "max-sm:hidden" : undefined}><PartnerRow job={j} source={partnerSource!} partnerId={partnerRows.get(i)!} /></li> : null}
        </Fragment>
      ))}
      {extraAt === folded.length && extraAt >= 0 ? <li className="sm:hidden">{phoneExtra!.node}</li> : null}
    </ul>
  );
}
