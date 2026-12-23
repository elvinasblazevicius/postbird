import { OPEN_DAY_ZONE } from "@/lib/open-day";
import type { Reason } from "@/lib/matching/score";
import { splitKeywords } from "@/lib/keywords";
import { stripBoardText } from "@/lib/board-text";
import { cache } from "react";
import { ALL_CATEGORIES, categoryBySlug } from "@/config/categories";
import { COUNTRIES, countryByCode, countryBySlug } from "@/config/countries";
import { GRADE_GROUPS, LANGUAGES, ORG_TYPES, REGIONS, regionBySlug, regionOf } from "@/config/regions";
import { LISTING_SETTINGS } from "@/config/import";
import { countriesInLocation, DROP_CHARS, FOLD_FROM, FOLD_TO, locationPatterns } from "@/lib/country-match";
import { sql, transaction } from "@/lib/db";
import { logoProtectedSql } from "@/lib/feeds/logos";
import { GENERAL_SERVICE_TITLE_SQL, gradeGroupOf, LOCAL_ONLY_GRADE_SQL, LOCAL_ONLY_TITLE_SQL, NATIONAL_OFFICER_TITLE_SQL, NO_LEVEL_CAPS_SQL, PROFESSIONAL_TITLE_SQL, titleGradeGroup } from "@/lib/grades";
import { ABBREVIATIONS, LONG_FORMS, categoriesForWord, foldText, gradeTitlePattern, interpretQuery, orgNamesForTerm, placeVariants, queryWords, searchTerms, singular, wordPattern, type QueryWords } from "@/lib/search-intent";

export type JobListItem = {
  id: number;
  /** Keyword searches in best-match order only: the title (or employer) holds the search's subject; false when only the description does. */
  title_match?: boolean;
  slug: string;
  title: string;
  org_name: string | null;
  org_slug: string | null;
  org_short: string | null;
  /** What follows /api/org-logo/ when the organization has a stored logo: its slug and, as browsers keep logos for a week, when it was stored. */
  org_logo: string | null;
  country_code: string | null;
  city: string | null;
  location_text: string | null;
  is_remote: boolean | null;
  category: string;
  job_type: string | null;
  grade: string | null;
  published_at: Date | null;
  first_seen_at: Date;
  deadline: string | null;
  status: string;
  is_demo: boolean;
  /** The employer's vacancy page (the card's Apply button); absent where a list is built without it. */
  apply_url?: string | null;
  /** For the card: minimum years of experience the posting asks for, required languages, organization type. */
  min_experience_years?: number | null;
  languages?: string[] | null;
  org_type?: string | null;
  /** The vacancy's text says nationals of the duty-station country only (src/lib/local-only.ts). */
  local_only?: boolean | null;
  /** The lowest education the vacancy asks for (src/lib/feeds/education.ts). */
  min_education?: string | null;
  /** No closing date: the text says applications are taken until the post is filled (src/lib/until-filled.ts). */
  until_filled?: boolean | null;
};

export type JobDetail = JobListItem & {
  /** Languages (besides English) the posting requires; the language filter uses only these. */
  languages: string[] | null;
  /** Languages (besides English) the posting calls desirable or an advantage. */
  desirable_languages: string[] | null;
  min_experience_years: number | null;
  summary: string | null;
  description_html: string | null;
  content_policy: string;
  /** The employer's own text, formatted (src/lib/vacancy-text.ts); null when its page couldn't be read. */
  page_html?: string | null;
  apply_url: string;
  apply_host: string;
  reference: string | null;
  org_type: string | null;
  updated_at: Date;
  last_seen_at: Date;
  /** Not shown anywhere yet: a new vacancy whose missing details are still being looked for (see isOpen). */
  held: boolean;
  sources: { source_title: string | null; feed_name: string; item_url: string | null }[];
};

export const JOB_TYPES = ["Fixed-term", "Temporary", "Consultancy", "Internship", "Traineeship", "Fellowship", "Volunteer", "Part-time", "Contract agent", "Temporary agent"] as const;

export const EXPERIENCE_BANDS = [
  { value: "0-2", name: "Up to 2 years", min: 0, max: 2 },
  { value: "3-5", name: "3–5 years", min: 3, max: 5 },
  { value: "6-9", name: "6–9 years", min: 6, max: 9 },
  { value: "10+", name: "10 years or more", min: 10, max: 99 },
] as const;

/**
 * The lowest education a vacancy asks for (jobs.min_education, src/lib/feeds/education.ts): the
 * values in the address and the stored values. A vacancy asking for any chosen level matches.
 */
export const EDUCATION_OPTIONS = [
  { value: "secondary", level: "Secondary", name: "Secondary school" },
  { value: "bachelor", level: "Bachelor's", name: "Bachelor's degree" },
  { value: "master", level: "Master's", name: "Master's degree" },
  { value: "phd", level: "PhD", name: "PhD" },
] as const;

export type JobFilters = {
  q?: string;
  /** Organization slugs; a listing at any of them matches. Sorted, no repeats. */
  org?: string[];
  /** Organization slugs to leave out: a listing at any of them never matches. Sorted, no repeats. */
  xorg?: string[];
  /**
   * Places to leave out, written like the "where" values: country slugs ("kenya") and "region-" plus a
   * region slug ("region-africa"). A vacancy whose place is known and in any of them never matches. Sorted, no repeats.
   */
  xwhere?: string[];
  /** The degree the vacancy asks for (EDUCATION_OPTIONS values); any of them matches. */
  edu?: string[];
  /** Country slugs; several are matched as "any of them" together with `region` (one "where" filter). Sorted, no repeats. */
  country?: string[];
  /** Region slugs (see `country`). Sorted, no repeats. */
  region?: string[];
  /** Grade groups ("P", "NO", "entry"…) or exact grades ("P-3"); a listing matches any of them. Sorted, no repeats. */
  grade?: string[];
  /** Organization types (ORG_TYPES values); any of them matches. Sorted, no repeats. */
  orgtype?: string[];
  /** Languages mentioned in the requirements; any of them matches. Sorted, no repeats. */
  lang?: string[];
  /** Experience bands (EXPERIENCE_BANDS values); any of them matches. Sorted, no repeats. */
  exp?: string[];
  /** Category slugs; any of them matches. Sorted, no repeats. */
  category?: string[];
  remote?: boolean;
  /** Contract types (JOB_TYPES); any of them matches. Sorted, no repeats. */
  type?: string[];
  posted?: "1" | "7" | "30";
  closing?: "7" | "30";
  /** Leave out posts usually open only to nationals or residents of the duty-station country (see src/lib/grades.ts). */
  hidelocal?: boolean;
  /** Leave out internships and traineeships (by contract type, or the word in the title). */
  hideintern?: boolean;
  /** Leave out consultancies and individual contracts (contract type or title word). */
  hideconsult?: boolean;
  /** Leave out volunteer posts (contract type or title word). */
  hidevol?: boolean;
  /** Leave out secondments (by the word in the title): posts filled by people their government or employer puts forward. */
  hidesecond?: boolean;
  /** The keywords only in job titles, not in the vacancy's text. */
  intitle?: boolean;
  /**
   * With the grade, experience, language or contract-type filter: also match listings that don't
   * state that detail (see DERIVED_FILTERS). Kept only while one of those filters is in use.
   */
  unstated?: boolean;
  sort?: "newest" | "deadline" | "relevance";
  page?: number;
  /**
   * Set by withSearchIntent, never read from the URL: the search words a filter was read from
   * (their TITLE match counts too, see QueryWords), and phrases typed in double quotes.
   */
  fromWords?: QueryWords["from"];
  exact?: string[];
  /** Email alerts only (never read from the URL): first seen after / up to these times, and no demo listings. */
  /** Shown on the site after / until (coalesce(listed_at, first_seen_at)): the alert and weekly-email windows. */
  listedAfter?: Date;
  listedUntil?: Date;
  excludeDemo?: boolean;
  /** Only vacancies with a search word in the title or summary (topicInTitleOrSummary): the closing-soon lists. */
  topicOnly?: boolean;
};

type SP = Record<string, string | string[] | undefined>;

/** Control characters (NUL, line breaks, DEL…): Postgres rejects NUL in text, and none belongs in a filter. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

/** A query parameter's first value, without control characters and surrounding spaces. */
const first = (v: string | string[] | undefined) => {
  const x = Array.isArray(v) ? v[0] : v;
  return typeof x === "string" ? x.replace(CONTROL_CHARS, " ").trim() || undefined : undefined;
};

/** Every value of a parameter that may be repeated, tidied like first() (at most 40: no filter offers more choices). */
const every = (v: string | string[] | undefined): string[] =>
  (Array.isArray(v) ? v : v === undefined ? [] : [v]).slice(0, 40).map((x) => first(x)).filter((x): x is string => Boolean(x));

/** Slugs are lower case: "IOM" or "Kenya" typed into an address still pick the organization or place. */
const slugs = (v: string | string[] | undefined): string[] => every(v).map((x) => x.toLowerCase());

/** The values without repeats, in a fixed (sorted) order, so the same choice always gives the same URL and saved search. */
const tidyList = (xs: string[]): string[] => [...new Set(xs)].sort();

/**
 * A grade filter value parseFilters keeps (upper case): a grade group ("P", "NO"), a grade of the
 * groups, or a grade as other organizations write their own scales ("A2 - A4", "CF1–CF6", "IICA 1–3",
 * "P-AL6", "SSA-8"): letters, digits, spaces, dots, slashes and dashes, with at least one digit, at
 * most 24 characters. Whether a listing ever had it is checked on the page (validFilters).
 */
export function isGradeValue(grade: string): boolean {
  if (GRADE_GROUPS.some((g) => g.value === grade || g.grades.includes(grade))) return true;
  if (UN_GRADE_RE.test(grade)) return true;
  // Written like a UN or EU grade but not one ("AD-4", "D-Z"): no such grade.
  if (/^(P|D|NO|G|GS|FS)-[0-9A-Z]$|^(AD|AST|AST\/SC)-\d+$|^FG-[IVX]+$/.test(grade)) return false;
  return /^[A-Z0-9][A-Z0-9 ./–-]{0,23}$/.test(grade) && /\d/.test(grade);
}

/** UN grades and service contracts outside the groups' lists ("P-7", "G-9", "SB-4", "ICS-11"). */
const UN_GRADE_RE = /^(P|D|NO|G|GS|FS)-[0-9A-E]$|^(ASG|USG)$|^(SB|SC|LICA|NPSA|IPSA|ICS)-\d{1,2}$/;

/** URL query parameters (a URLSearchParams or query string) as parseFilters reads them, keeping repeated parameters. */
export function searchParamsRecord(params: URLSearchParams | string): SP {
  const p = typeof params === "string" ? new URLSearchParams(params) : params;
  const out: Record<string, string[]> = {};
  for (const [k, v] of p) (out[k] ??= []).push(v);
  return out;
}

/** Filters from a query string such as a saved search ("grade=P-3&grade=P-4&where=kenya"). */
export function filtersFromQuery(query: string): JobFilters {
  return parseFilters(searchParamsRecord(query));
}

/** The highest page number read from an address (a larger one is read as this, then sent to the last page). */
export const MAX_PAGE = 100_000;

/** Read filters from the URL, ignoring anything invalid. */
export function parseFilters(sp: SP): JobFilters {
  const f: JobFilters = {};
  // Several "q" values are one keyword list: before the page's scripts have loaded (or without them),
  // the search box sends what was typed and the keywords already chosen separately (keyword-field.tsx).
  // Repeats (a keyword typed again before the page loaded) are dropped, ignoring case.
  const qs = (Array.isArray(sp.q) ? sp.q : [sp.q]).map(first).filter(Boolean);
  const q = qs.length > 1
    ? splitKeywords(qs.join(", ")).filter((k, i, all) => all.findIndex((o) => o.toLowerCase() === k.toLowerCase()) === i).slice(0, 8).join(", ")
    : qs.join(", ");
  if (q) f.q = q.slice(0, 240);
  const orgs = slugs(sp.org).filter((org) => /^[a-z0-9-]{1,80}$/.test(org));
  if (orgs.length) f.org = tidyList(orgs);
  // "where" is the combined region/country field used by the search forms; it, "country", "region"
  // and "grade" may be repeated (where=kenya&where=uganda): a listing then matches any of them.
  const countries: string[] = [];
  const regions: string[] = [];
  for (const where of slugs(sp.where)) {
    if (where.startsWith("region-") && regionBySlug(where.slice(7))) regions.push(where.slice(7));
    else if (countryBySlug(where)) countries.push(where);
  }
  for (const country of slugs(sp.country)) if (countryBySlug(country)) countries.push(country);
  for (const region of slugs(sp.region)) if (regionBySlug(region)) regions.push(region);
  if (countries.length) f.country = tidyList(countries);
  if (regions.length) f.region = tidyList(regions);
  // "GS-6" is stored "G-6" (src/lib/feeds/extract.ts): one spelling, so one box and one chip.
  const grades = every(sp.grade).map((g) => g.toUpperCase().replace(/\s+/g, " ").replace(/^GS-([1-7])$/, "G-$1")).map((g) => GRADE_GROUPS.find((x) => x.value.toUpperCase() === g)?.value ?? g).filter(isGradeValue);
  if (grades.length) f.grade = tidyList(grades);
  const orgtypes = slugs(sp.orgtype).filter((o) => ORG_TYPES.some((t) => t.value === o));
  if (orgtypes.length) f.orgtype = tidyList(orgtypes);
  const langs = every(sp.lang).flatMap((l) => (LANGUAGES as readonly string[]).find((x) => x.toLowerCase() === l.toLowerCase()) ?? []);
  if (langs.length) f.lang = tidyList(langs);
  const exps = every(sp.exp).filter((e) => EXPERIENCE_BANDS.some((b) => b.value === e));
  if (exps.length) f.exp = tidyList(exps);
  const edus = every(sp.edu).filter((e) => EDUCATION_OPTIONS.some((o) => o.value === e));
  if (edus.length) f.edu = tidyList(edus);
  // Unknown organizations (here and in "org") are dropped on the page, which can look them up (validFilters).
  const xorgs = slugs(sp.xorg).filter((x) => /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 20);
  if (xorgs.length) f.xorg = tidyList(xorgs);
  // Places to leave out: the same values as "where" (unknown places are dropped).
  const xwheres = slugs(sp.xwhere).filter((x) => (x.startsWith("region-") ? Boolean(regionBySlug(x.slice(7))) : Boolean(countryBySlug(x)))).slice(0, 20);
  if (xwheres.length) f.xwhere = tidyList(xwheres);
  const categories = slugs(sp.category).filter((c) => categoryBySlug(c));
  if (categories.length) f.category = tidyList(categories);
  if (["1", "true", "yes"].includes((first(sp.remote) ?? "").toLowerCase())) f.remote = true;
  const types = every(sp.type).flatMap((t) => (JOB_TYPES as readonly string[]).find((k) => k.toLowerCase() === t.toLowerCase()) ?? []);
  if (types.length) f.type = tidyList(types);
  const posted = first(sp.posted);
  if (posted === "1" || posted === "7" || posted === "30") f.posted = posted;
  const closing = first(sp.closing);
  if (closing === "7" || closing === "30") f.closing = closing;
  if (first(sp.hidelocal) === "1") f.hidelocal = true;
  if (first(sp.hideintern) === "1") f.hideintern = true;
  if (first(sp.hideconsult) === "1") f.hideconsult = true;
  if (first(sp.hidevol) === "1") f.hidevol = true;
  if (first(sp.hidesecond) === "1") f.hidesecond = true;
  if (first(sp.intitle) === "1") f.intitle = true;
  if (first(sp.unstated) === "1" && derivedFilters(f).length) f.unstated = true;
  const sort = first(sp.sort);
  if (sort === "deadline" || sort === "relevance" || sort === "newest") f.sort = sort;
  // Any page number: one past the last is sent to the last page (JobsBrowser), however far past it is.
  const pageText = first(sp.page) ?? "";
  if (/^\d{1,12}$/.test(pageText) && Number(pageText) > 1) f.page = Math.min(Number(pageText), MAX_PAGE);
  return f;
}

/** Build a shareable /jobs URL for a set of filters. */
export function jobsUrl(f: JobFilters, base = "/jobs"): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  for (const o of f.org ?? []) p.append("org", o);
  for (const c of f.country ?? []) p.append("country", c);
  for (const r of f.region ?? []) p.append("region", r);
  for (const g of f.grade ?? []) p.append("grade", g);
  for (const o of f.orgtype ?? []) p.append("orgtype", o);
  for (const l of f.lang ?? []) p.append("lang", l);
  for (const e of f.exp ?? []) p.append("exp", e);
  for (const e of f.edu ?? []) p.append("edu", e);
  for (const x of f.xorg ?? []) p.append("xorg", x);
  for (const x of f.xwhere ?? []) p.append("xwhere", x);
  for (const c of f.category ?? []) p.append("category", c);
  if (f.remote) p.set("remote", "1");
  for (const t of f.type ?? []) p.append("type", t);
  if (f.posted) p.set("posted", f.posted);
  if (f.closing) p.set("closing", f.closing);
  if (f.hidelocal) p.set("hidelocal", "1");
  if (f.hideintern) p.set("hideintern", "1");
  if (f.hideconsult) p.set("hideconsult", "1");
  if (f.hidevol) p.set("hidevol", "1");
  if (f.hidesecond) p.set("hidesecond", "1");
  if (f.intitle && f.q) p.set("intitle", "1");
  if (f.unstated && derivedFilters(f).length) p.set("unstated", "1");
  // With keywords "Best match" is the default order, so "Newest" has to be in the URL then.
  if (f.sort && (f.sort !== "newest" || f.q)) p.set("sort", f.sort);
  if (f.page && f.page > 1) p.set("page", String(f.page));
  const s = p.toString();
  return s ? `${base}?${s}` : base;
}

/** How many filters are in use; each place, grade and organization of a multiple choice counts once. */
export function activeFilterCount(f: JobFilters): number {
  const multi = [f.country, f.region, f.grade, f.org, f.orgtype, f.category, f.type, f.lang, f.exp, f.edu, f.xorg, f.xwhere].reduce((n, l) => n + (l?.length ?? 0), 0);
  return multi + [f.q, f.remote, f.posted, f.closing, f.hidelocal, f.hideintern, f.hideconsult, f.hidevol, f.hidesecond, f.intitle && f.q].filter(Boolean).length;
}

/** A listing is shown while active and not past its published closing date (checked at query time, between syncs). */
/** Open and shown: a new vacancy is held (not shown anywhere) until its missing details have been looked for (markListed in src/lib/feeds/sync.ts). */
const isOpen = () => sql`j.status = 'active' and not j.held and (j.deadline is null or j.deadline >= (now() at time zone ${OPEN_DAY_ZONE})::date)`;

type Frag = ReturnType<typeof isOpen>;

/**
 * Open, and not an older copy of a vacancy that is listed again: employers often post the same
 * vacancy twice (same title, organization, place and closing date; sameVacancyKey in
 * src/components/job-card.tsx). Only the newest copy is listed and counted, so "1–20 of 661" and
 * the cards on the pages always agree. An older copy keeps its own page (links and saved jobs work).
 * A newer copy still held for its details doesn't hide the older one, or the vacancy would vanish meanwhile.
 */
export const isListed = () => sql`${isOpen()} and not exists (
  select 1 from jobs d
  where d.id <> j.id and d.status = 'active' and not d.held and (d.deadline is null or d.deadline >= (now() at time zone ${OPEN_DAY_ZONE})::date)
    and lower(btrim(d.title)) = lower(btrim(j.title))
    and d.organization_id is not distinct from j.organization_id
    and d.country_code is not distinct from j.country_code
    and lower(coalesce(d.city, d.location_text, '')) = lower(coalesce(j.city, j.location_text, ''))
    and d.deadline is not distinct from j.deadline
    and d.is_demo = j.is_demo
    and (coalesce(d.published_at, d.first_seen_at), d.id) > (coalesce(j.published_at, j.first_seen_at), j.id))`;

/** Apply what the search words mean ("un", "remote", "internship", a country) as filters. */
export function withSearchIntent(f: JobFilters): JobFilters {
  if (!f.q) return f;
  // Several keywords: each is searched as written (any of them), without reading filters from the words.
  if (splitKeywords(f.q).length > 1) return f;
  const i = interpretQuery(f.q);
  const words = queryWords(f.q);
  // Only for the filters these words set (a filter chosen in the form is exact).
  const fromWords: QueryWords["from"] = {
    grade: !f.grade?.length && i.grade ? words.from.grade : undefined,
    type: !f.type?.length && i.type ? words.from.type : undefined,
    country: !f.country?.length && !f.region?.length && i.country ? words.from.country : undefined,
    region: !f.country?.length && !f.region?.length && !i.country && i.region ? words.from.region : undefined,
    lang: !f.lang?.length && i.lang ? i.lang : undefined,
  };
  return {
    ...f,
    fromWords: f.fromWords ?? fromWords,
    exact: f.exact ?? (words.exact.length ? words.exact : undefined),
    q: i.text ?? undefined,
    orgtype: f.orgtype?.length ? f.orgtype : i.orgtype ? [i.orgtype] : undefined,
    remote: f.remote || i.remote || undefined,
    type: f.type?.length ? f.type : i.type ? [i.type] : undefined,
    grade: f.grade?.length ? f.grade : i.grade ? [i.grade] : undefined,
    lang: f.lang?.length ? f.lang : i.lang ? [i.lang] : undefined,
    exp: f.exp?.length ? f.exp : i.exp ? [i.exp] : undefined,
    country: f.country?.length ? f.country : f.region?.length || !i.country ? undefined : [i.country],
    // A region read from the words ("africa"), unless a place is already chosen in the filter.
    region: f.region?.length ? f.region : f.country?.length || !i.region ? undefined : [i.region],
    // "Best match" needs words to rank by: words left as text, or words read as a filter (their title match ranks).
    sort: !i.text && !Object.values(f.fromWords ?? fromWords).some(Boolean) && f.sort === "relevance" ? undefined : f.sort,
  };
}

/**
 * Whether a search can be put in "Best match" order (its default): words are left to search for, or
 * some were read as filters ("consultant" → contract type), whose word in a title ranks first.
 */
export function canRankByMatch(f: JobFilters): boolean {
  const r = withSearchIntent(f);
  return Boolean(r.q || Object.values(r.fromWords ?? {}).some(Boolean));
}

/**
 * For "Best match": 1 when the title holds a word that a filter was read from ("consultant" →
 * Consultancy, "p3" → P-3, "kenya" → Kenya), so "Consultant" titles come before consultancies that
 * don't say so in their title; 0 otherwise. Null when no filter was read from the words.
 */
function fromWordsInTitle(f: JobFilters): Frag | null {
  const w = f.fromWords;
  if (!w) return null;
  const parts: Frag[] = [];
  const typeWord = typeTitlePattern(w.type);
  if (typeWord && f.type?.length) parts.push(sql`pb_fold(j.title) ~ ${typeWord}`);
  const grade = w.grade && f.grade?.length ? gradeTitlePattern(w.grade) : null;
  if (grade) parts.push(sql`pb_fold(j.title) ~ ${grade}`);
  if (w.country && f.country?.length) {
    const t = titleNamesCountries(f.country.flatMap((x) => countryBySlug(x)?.code ?? []));
    if (t) parts.push(t);
  } else if (w.region && f.region?.length) parts.push(sql`pb_fold(j.title) ~ ${phrasePattern(w.region)}`);
  if (w.lang && f.lang?.length) parts.push(sql`pb_fold(j.title) ~ ${wordPattern(foldText(w.lang))}`);
  return parts.length ? sql`(case when ${parts.reduce((a, b) => sql`${a} or ${b}`)} then 1 else 0 end)` : null;
}

/** The contract word read from the search as a whole word of a title ("intern", "interns", "internship"), never the start of another word ("International"). */
function typeTitlePattern(word: string | undefined): string | null {
  const stem = word ? foldText(word).replace(/(ships?|s)$/, "") : null;
  return stem ? `\\m${stem}(s|ship|ships)?\\M` : null;
}

/** The columns of a list card (JobListItem), for `jobs j left join organizations o`. Exported for the city pages' list (src/lib/landing.ts). */
export const listColumns = () => sql`
  j.id::int as id, j.slug, j.title, o.name as org_name, o.slug as org_slug, o.short_name as org_short,
  case when o.logo is not null and not ${logoProtectedSql("o")} then o.slug || '?v=' || coalesce(extract(epoch from o.logo_checked_at)::bigint, 0) end as org_logo,
  j.country_code, j.city, j.location_text, j.is_remote, j.category, j.job_type, j.grade,
  j.published_at, j.first_seen_at, j.deadline::text as deadline, j.status, j.is_demo, j.apply_url,
  j.min_experience_years, j.languages, o.org_type, j.local_only, j.min_education, j.until_filled`;

/** The location text normalized exactly like normalizePlace() in src/lib/country-match.ts. */
const FOLD_FROM_SQL = [...FOLD_FROM].join("") + [...FOLD_FROM].map((c) => c.toUpperCase()).join("") + DROP_CHARS;
const FOLD_TO_SQL = FOLD_TO + FOLD_TO;
const placeText = () =>
  sql`(' ' || regexp_replace(translate(lower(coalesce(j.location_text, '')), ${FOLD_FROM_SQL}, ${FOLD_TO_SQL}), '[^a-z0-9]+', ' ', 'g') || ' ')`;

/** The title normalized like placeText, for country names in titles. */
const titlePlaceText = () =>
  sql`(' ' || regexp_replace(translate(lower(coalesce(j.title, '')), ${FOLD_FROM_SQL}, ${FOLD_TO_SQL}), '[^a-z0-9]+', ' ', 'g') || ' ')`;

/** The title names one of these countries (longer names of other countries taken out first, as for the location). */
function titleNamesCountries(codes: string[]): Frag | null {
  const p = locationPatterns(codes);
  return p ? sql`regexp_replace(${titlePlaceText()}, ${p.strip}, ' ', 'g') ~ ${p.match}` : null;
}

/**
 * Jobs in any of these countries: the listing's country, or a country its
 * location text names (a listing for "Nairobi, Kenya; Kampala, Uganda" is in both).
 */
export function placeCondition(codes: string[]): Frag {
  const p = locationPatterns(codes);
  if (!p) return sql`j.country_code = any(${codes})`;
  return sql`(j.country_code = any(${codes}) or regexp_replace(${placeText()}, ${p.strip}, ' ', 'g') ~ ${p.match})`;
}

/**
 * Filters read from the text of a posting (grade, experience, languages, contract type). A posting
 * that doesn't state the detail can't match them, so they leave such listings out unless
 * `unstated` is set.
 */
export const DERIVED_FILTERS = ["grade", "exp", "lang", "type", "edu"] as const;
export type DerivedFilter = (typeof DERIVED_FILTERS)[number];

/** The derived filters in use, including those read from the search words ("p3", "internship", "french"). */
export function derivedFilters(f: JobFilters): DerivedFilter[] {
  const read = withSearchIntent(f);
  return DERIVED_FILTERS.filter((k) => Boolean(read[k]?.length));
}

/** The filters a visitor can set (and remove one at a time). */
export const FILTER_KEYS = ["q", "org", "where", "grade", "orgtype", "lang", "exp", "category", "remote", "type", "posted", "closing", "hidelocal", "hideintern", "hideconsult", "hidevol", "hidesecond", "edu", "xorg", "xwhere", "intitle"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

/** "all": every search word must match (the normal search). "any": at least one word (the fallback when nothing matches all). */
export type MatchMode = "all" | "any";

/** The search's terms: single words, and organization names of several words kept together (see searchTerms). */
function searchWords(q: string): string[] {
  return searchTerms(q);
}

/** Words this long or longer may also match a title word spelled a little differently ("finanse" → "Finance"). */
const TYPO_MIN_LENGTH = 5;
/** How close a search word must be to a word of the title (pg_trgm word_similarity, 0 to 1; 0.6 is pg_trgm's default). */
const TYPO_TITLE_SIMILARITY = 0.6;
/** How close a word must be to be offered as "Did you mean …?" (pg_trgm similarity). */
const TYPO_SUGGEST_SIMILARITY = 0.4;

/**
 * The loose fallback is tried when a search found nothing and either has two or more words (any of
 * them may match) or is one word long enough to be a misspelling of a title word.
 */
export function wantsLooseMatch(q: string | undefined, total: number): boolean {
  if (total !== 0 || !q) return false;
  const words = searchWords(q);
  // One word that found nothing finds nothing: a vacancy without the word isn't shown.
  return words.length > 1;
}

/**
 * One search term matches a listing when it appears as a word (not inside another word: "un" never
 * matches "fund") in the title, the organization's name or short name, or the category name, when
 * it is another name of the organization ("msf", "doctors without borders"), or when it is in the
 * indexed text (title, location, grade, type, summary). Accents don't matter on either side:
 * both are folded (pb_fold in db/migrations/007, foldText in src/lib/search-intent.ts).
 */
function wordCondition(t: string): Frag {
  const folded = foldText(t);
  const notAfter = NOT_AFTER[folded];
  if (notAfter) return notAfterCondition(folded, notAfter);
  // An abbreviation for a field of work ("M&E", "HR", "IT"): its category, or the abbreviation in the
  // title or the organization's name. Never the running text, where "it" and "hr" are ordinary words.
  const abbr = ABBREVIATIONS[folded];
  if (abbr) {
    const cat = abbr.categories.length ? sql`j.category = any(${abbr.categories}) or ` : sql``;
    return sql`(${cat}pb_fold(j.title) ~ ${abbr.title} or pb_fold(o.short_name) ~ ${abbr.title})`;
  }
  const p = wordPattern(folded);
  // A duty station's name ("geneva") is never looked for in the full text: "meetings in Geneva" in a Vienna post isn't a Geneva job.
  const placeName = placeVariants(t).length > 0;
  let c = sql`(pb_fold(j.title) ~ ${p} or pb_fold(o.name) ~ ${p} or pb_fold(o.short_name) ~ ${p}`;
  const orgNames = orgNamesForTerm(t);
  if (orgNames.length) c = sql`${c} or pb_fold(o.name) = any(${orgNames}) or pb_fold(o.short_name) = any(${orgNames})`;
  const cats = categoriesForWord(t);
  // A field of work named by the word counts only when the vacancy's text also has the word: a result always holds it.
  if (cats.length) c = sql`${c} or (j.category = any(${cats}) and j.search_full @@ plainto_tsquery('simple', ${folded}))`;
  const plain = /^[a-z0-9]+$/.test(folded);
  if (orgNames.length && folded.includes(" ")) {
    // An organization's name of several words ("save the children"): the organization or the title,
    // not every text that happens to hold those words.
  } else if (plain && folded.length <= SHORT_WORD_MAX) {
    // Short words ("who", "it", "us") are ordinary words in running text: only the title, place, grade and contract type count.
    c = sql`${c} or j.search_folded @@ to_tsquery('simple', ${`${folded}:AB`})`;
  } else if (/[\p{L}\p{N}]/u.test(t)) {
    c = sql`${c} or j.search_folded @@ plainto_tsquery('simple', ${folded})`;
    // A plural also finds the singular in the text ("engineers" → "engineer…").
    const one = singular(folded);
    if (plain && one !== folded) c = sql`${c} or j.search_folded @@ to_tsquery('simple', ${`${one} | ${folded}`})`;
  }
  // The vacancy's full text (the employer's page, or the feed's description: migration 028), for
  // words that are rare in vacancy texts: skills, tools, languages ("russian", "stata", "gis").
  // A word found in more than FULL_TEXT_MAX_SHARE of open vacancies ("health", "who") is too common
  // there to mean the vacancy is about it.
  if (plain && folded.length >= 3 && !placeName) {
    c = sql`${c} or (${fullTextHas(sql`plainto_tsquery('simple', ${folded})`)}
      and (select count(*) from jobs x where x.status = 'active' and x.search_full @@ plainto_tsquery('simple', ${folded}))
          <= ${FULL_TEXT_MAX_SHARE}::float8 * (select count(*) from jobs x where x.status = 'active'))`;
  }
  const places = placeTsQuery([t]);
  if (places) c = sql`${c} or j.search_folded @@ to_tsquery('simple', ${places})`;
  return sql`${c})`;
}

/**
 * Words that mean something else after certain words: a search for "intelligence" is about
 * intelligence work, not "artificial intelligence" or "emotional intelligence".
 */
const NOT_AFTER: Record<string, string[]> = { intelligence: ["artificial", "emotional"] };

/**
 * `word` anywhere but right after one of `before`: in the title or the organization's name (any
 * other occurrence counts), or in the vacancy's text when the text never has it after one of them.
 */
function notAfterCondition(word: string, before: string[]): Frag {
  const title = `${before.map((b) => `(?<!${b}[^a-z0-9]{1,3})`).join("")}\\m${word}\\M`;
  const text = `${word} & ${before.map((b) => `!(${b} <-> ${word})`).join(" & ")}`;
  return sql`(pb_fold(j.title) ~ ${title} or pb_fold(o.name) ~ ${title} or j.search_full @@ to_tsquery('simple', ${text}))`;
}

/**
 * Close word families: a search word also finds the other forms of the same job or subject ("data analyst"
 * finds "Data Analysis Specialist" and "Data Analytics Officer"). Hand-picked, so only forms that mean the
 * same work are joined: "developer" is NOT joined with "development", which is in most UN vacancies. The
 * other forms count in job TITLES only (a phrase's title, or a single word's: wordFamilyInTitle), never in the
 * vacancy's full text, where "data analysis" listed as a skill doesn't make a data analyst post.
 */
const WORD_FAMILIES: string[][] = [
  ["analyst", "analysts", "analysis", "analyses", "analytics", "analytical"],
  ["coordinator", "coordinators", "coordination"],
  ["economist", "economists", "economics"],
  ["statistician", "statisticians", "statistics", "statistical"],
  ["researcher", "researchers", "research"],
  ["translator", "translators", "translation"],
  ["auditor", "auditors", "audit", "audits", "auditing"],
  ["accountant", "accountants", "accounting"],
  ["engineer", "engineers", "engineering"],
  ["investigator", "investigators", "investigation", "investigations"],
  ["evaluator", "evaluators", "evaluation", "evaluations"],
  ["communication", "communications"],
  ["programme", "programmes", "program", "programs"],
  // British and American spellings, and the two spellings of adviser: either one finds both.
  ["advisor", "advisors", "adviser", "advisers"],
  ["organisation", "organisations", "organization", "organizations"],
  ["labour", "labor"],
  ["centre", "centres", "center", "centers"],
  ["defence", "defense"],
  ["modelling", "modeling"],
  ["catalogue", "catalog"],
];
const FAMILY_OF = new Map(WORD_FAMILIES.flatMap((f) => f.map((w) => [w, f] as const)));
/**
 * One way only: "management" finds Manager posts, but "manager" doesn't find every "Information
 * Management Officer" or "Records Management Assistant".
 */
const ONE_WAY: Record<string, string[]> = { management: ["manager", "managers"] };

/** A folded word's family (itself first), or just the word. */
export function wordFamily(word: string): string[] {
  const f = FAMILY_OF.get(word) ?? (ONE_WAY[word] ? [word, ...ONE_WAY[word]] : null);
  return f ? [word, ...f.filter((w) => w !== word)] : [word];
}

/** A single search word's other forms, in the title only ("analyst" → a "Data Analysis Specialist" title). */
function wordFamilyInTitle(word: string): Frag | null {
  const others = wordFamily(word).slice(1);
  if (!others.length) return null;
  return sql`pb_fold(j.title) ~ ${`\\m(${others.join("|")})\\M`}`;
}

/**
 * A keyword of several words that names one thing ("information analyst", "open source
 * intelligence"): its words in that order (the last one singular or plural), side by side in the
 * vacancy's text, or in the title with at most two words between ("Finance and Budget Officer"
 * for "finance officer"). Never the words scattered through the text: "information" in one
 * paragraph and "analyst" in another is not an information analyst post.
 */
function phraseCondition(words: string[]): Frag {
  const last = words[words.length - 1];
  // Each word with its family (WORD_FAMILIES); the last one also singular ("officers" → "officer").
  const alts = words.map((w, i) => [...new Set([...wordFamily(w), ...(i === words.length - 1 ? [singular(last)] : [])])]);
  const gap = "(?:[^a-z0-9]+[a-z0-9&]+){0,2}[^a-z0-9]+";
  // A name that titles often abbreviate ("human resources" → "HR", LONG_FORMS) counts as one word: the name or the abbreviation.
  const segments: { from: number; to: number; re: string }[] = [];
  for (let i = 0; i < words.length;) {
    const len = [4, 3, 2].find((n) => i + n <= words.length && LONG_FORMS[words.slice(i, i + n).join(" ")]);
    const re = len
      ? `(?:${alts.slice(i, i + len).map((a) => `(?:${a.join("|")})`).join(gap)}|${LONG_FORMS[words.slice(i, i + len).join(" ")]})`
      : `(?:${alts[i].join("|")})`;
    segments.push({ from: i, to: i + (len ?? 1), re });
    i += len ?? 1;
  }
  const titleRe = `\\m${segments.map((g) => g.re).join(gap)}\\M`;
  // The full text: the words as typed side by side (the last one also singular), never other forms.
  const lastForms = [...new Set([last, singular(last)])];
  const textQuery = [...words.slice(0, -1), lastForms.length > 1 ? `(${lastForms.join(" | ")})` : last].join(" <-> ");
  const each = [sql`(pb_fold(j.title) ~ ${titleRe} or ${fullTextHas(sql`to_tsquery('simple', ${textQuery})`)})`];
  // Or every word (or a form of it) in the title or the employer's name, in any order ("medecins nurse": a nurse post at Médecins Sans Frontières).
  const named = segments.map(({ from, to, re }) => {
    const w = words[from];
    const forms = to - from > 1 ? `\\m${re}\\M` : alts[from].length > 1 ? `\\m(?:${alts[from].join("|")})\\M` : wordPattern(w);
    const p = NOT_AFTER[w] ? `${NOT_AFTER[w].map((b) => `(?<!${b}[^a-z0-9]{1,3})`).join("")}${forms}` : forms;
    return sql`(pb_fold(j.title) ~ ${p} or pb_fold(o.name) ~ ${p} or pb_fold(o.short_name) ~ ${p})`;
  }).reduce((a, b) => sql`${a} and ${b}`);
  const any = [...each, named].reduce((a, b) => sql`${a} or ${b}`);
  // A phrase starting with a word that means something else after certain words ("intelligence analysis", not "artificial intelligence analysis").
  const notAfter = NOT_AFTER[words[0]];
  if (!notAfter) return sql`(${any})`;
  const title = `${notAfter.map((b) => `(?<!${b}[^a-z0-9]{1,3})`).join("")}${titleRe}`;
  return sql`((${any}) and (pb_fold(j.title) ~ ${title} or not j.search_full @@ to_tsquery('simple', ${notAfter.map((b) => `(${b} <-> ${textQuery})`).join(" | ")})))`;
}

/**
 * An employer's standard text (the paragraph about the organization, its values, how to apply) is on
 * every one of its vacancy pages: a word or phrase found in at least this share of one employer's open
 * vacancies (of BOILERPLATE_MIN_JOBS or more) is read as that text, and doesn't make its vacancies
 * match through their full text (their titles and summaries still count).
 */
const BOILERPLATE_SHARE = 0.6;
const BOILERPLATE_MIN_JOBS = 5;

/**
 * The vacancy's full text holds the tsquery, outside its employer's standard text (BOILERPLATE_SHARE).
 * The employers are worked out once per query (an uncorrelated subquery), not once per vacancy.
 */
function fullTextHas(query: Frag): Frag {
  // Matches are counted through the full-text index (search_full @@ … in a WHERE, not inside count(*) filter,
  // which would read every vacancy's text), and each employer's total separately: a few ms, not hundreds.
  return sql`(j.search_full @@ ${query} and coalesce(j.organization_id, 0) <> all(array(
    select t.organization_id
    from (select organization_id, count(*) as n from jobs
          where status = 'active' and organization_id is not null
          group by organization_id having count(*) >= ${BOILERPLATE_MIN_JOBS}) t
    join (select organization_id, count(*) as h from jobs
          where status = 'active' and organization_id is not null and search_full @@ ${query}
          group by organization_id) m using (organization_id)
    where m.h >= ${BOILERPLATE_SHARE}::float8 * t.n)))`;
}

/** See wordCondition: the share of open vacancies above which a word is too common to be looked for in their full text. */
const FULL_TEXT_MAX_SHARE = 0.2;

/** Words up to this long match the title, place, grade and contract type only, never the running text. */
const SHORT_WORD_MAX = 4;

/**
 * A phrase as a Postgres regex for folded text: its words in that order, as whole words ("finance
 * officer" → "\mfinance[^a-z0-9]+officer\M"), with up to `gap` other words between them.
 */
function phrasePattern(phrase: string, gap = 0): string {
  const words = foldText(phrase).split(/[^a-z0-9&]+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const between = gap ? `(?:[^a-z0-9]+[a-z0-9&]+){0,${gap}}[^a-z0-9]+` : "[^a-z0-9]+";
  return `\\m${words.join(between)}\\M`;
}

/**
 * How well the TITLE answers the search, for the "Best match" order: 3 when the search names the
 * organization, 2 when the title is exactly the search, 1 when the title holds the search's words
 * as a phrase (or its one word), 0 otherwise. Without this a vacancy titled exactly "Finance
 * Officer" could rank below ones that only mention the words.
 */
function titleBoost(q: string): Frag {
  const folded = foldText(q).trim();
  const orgNames = orgNamesForTerm(q);
  const org = orgNames.length ? sql`when pb_fold(o.name) = any(${orgNames}) or pb_fold(o.short_name) = any(${orgNames}) then 3` : sql``;
  // 0::int, not a bare 0: Postgres reads a bare number in ORDER BY as a column position and rejects 0.
  if (!/[a-z0-9]/.test(folded)) return sql`0::int`;
  return sql`(case ${org} when pb_fold(j.title) = ${folded} then 2 when pb_fold(j.title) ~ ${phrasePattern(folded)} then 1 else 0 end)`;
}

/** How many of the search's words the title holds: a title naming the job ranks above a text that only mentions it. */
function titleWordHits(q: string): Frag {
  const terms = [...new Set(searchWords(interpretQuery(q).text ?? q).map(foldText).filter((t) => /[a-z0-9]/.test(t)))].slice(0, 8);
  if (!terms.length) return sql`0::int`;
  // A duty station's name counts when the vacancy is there ("finance geneva": Geneva posts with finance in the title first).
  return terms.map((t) => {
    const place = placeTsQuery([t]);
    return place
      ? sql`(case when pb_fold(j.title) ~ ${wordPattern(t)} or j.search_folded @@ to_tsquery('simple', ${place}) then 1 else 0 end)`
      : sql`(case when pb_fold(j.title) ~ ${wordPattern(t)} then 1 else 0 end)`;
  }).reduce((a, b) => sql`${a} + ${b}`);
}

/**
 * For the closing-soon lists: a keyword search's subject in the title or summary of the vacancy,
 * not only somewhere in its full text ("nutrition" never brings a Budget Officer post that mentions
 * nutrition once). At least one of the search's words must be there; places, organization names
 * and abbreviations for a field of work are already matched exactly, so they don't count here.
 * True for a search without such words.
 */
export function topicInTitleOrSummary(q: string | undefined): Frag {
  return topicIn(q, "AC") ?? sql`true`;
}

/**
 * The search's subject in the vacancy's title, or the search names its employer: results that only
 * mention the words in their description come after these, under a line saying so (searchJobs).
 */
function topicInTitle(q: string): Frag | null {
  const orgNames = orgNamesForTerm(q);
  const words = topicIn(q, "A");
  if (!words) return null; // nothing but places or employers: every result matches them exactly
  const org = orgNames.length ? sql`pb_fold(o.name) = any(${orgNames}) or pb_fold(o.short_name) = any(${orgNames}) or ` : sql``;
  return sql`(${org}${words})`;
}

/** Null when the search has no word to look for (only places, employers or field abbreviations). */
function topicIn(q: string | undefined, weights: "A" | "AC"): Frag | null {
  if (!q) return null;
  const terms = [...new Set(searchWords(interpretQuery(q).text ?? q).map(foldText))]
    .filter((t) => /^[a-z0-9]+$/.test(t) && !placeVariants(t).length && !orgNamesForTerm(t).length && !ABBREVIATIONS[t])
    .slice(0, 8);
  if (!terms.length) return null;
  // Word forms count ("agua" finds "aguas", "ingeniero" finds "Ingeniería", "finance" finds "financial"):
  // a word of six letters or more without its last vowel, as a prefix.
  const stem = (t: string) => (t.length >= 6 ? t.replace(/[aeiou]$/, "") : t);
  const query = terms.map((t) => {
    // A word's family too (WORD_FAMILIES): a "Data Analysis Specialist" title found by "analyst" is a title match.
    const forms = [...new Set([...wordFamily(t), singular(t)])].map((w) => `${stem(w)}:*${weights}`);
    return forms.length > 1 ? `(${forms.join(" | ")})` : forms[0];
  }).join(" | ");
  return sql`(j.search_folded @@ to_tsquery('simple', ${query}))`;
}

/**
 * The other names of the duty stations among these terms (placeVariants: "geneve" → Geneva, Genf…)
 * as a tsquery matched against the location part of the search text only (weight B: location,
 * city, grade, type), so "roma" finds Rome but not "Roma inclusion" in a title. Null when no term
 * is a known duty station. The names come from a fixed list of plain lower-case words.
 */
function placeTsQuery(terms: string[]): string | null {
  const names = [...new Set(terms.flatMap(placeVariants))].filter((n) => /^[a-z]+( [a-z]+)*$/.test(n));
  if (!names.length) return null;
  return names.map((n) => `(${n.split(" ").map((w) => `${w}:B`).join(" <-> ")})`).join(" | ");
}

/** The tsquery the "Best match" order ranks by: the search words, or any other name of a duty station in them. */
function rankQuery(q: string): Frag {
  const places = placeTsQuery(searchWords(q));
  const words = sql`websearch_to_tsquery('simple', ${foldText(q)})`;
  return places ? sql`(${words} || to_tsquery('simple', ${places}))` : words;
}

/**
 * A term in the loose fallback: as wordCondition, or (for words of TYPO_MIN_LENGTH letters or more)
 * a word of the title spelled almost the same way. pb_word_similarity is pg_trgm's word_similarity,
 * or always 0 where the database has no pg_trgm (db/migrations/011).
 */
function looseWordCondition(t: string): Frag {
  const folded = foldText(t);
  if (folded.length < TYPO_MIN_LENGTH || folded.includes(" ")) return wordCondition(t);
  const stem = loosePrefix(t);
  // Similar words only in the TITLE: in running text a word start ("unit" in "United") finds unrelated vacancies.
  const prefix = stem && stem !== folded ? sql` or pb_fold(j.title) ~ ${`\\m${stem}`}` : sql``;
  return sql`(${wordCondition(t)}${prefix} or pb_word_similarity(${folded}, pb_fold(j.title)) >= ${TYPO_TITLE_SIMILARITY})`;
}

/**
 * The start of a word that the loose fallback also matches, for words of TYPO_MIN_LENGTH letters
 * or more: the word without a common ending ("finance" → "financ", so it finds "Financing" and
 * "Financial"; "monitoring" → "monitor"). Null for shorter words and anything but plain letters
 * and digits (the prefix goes into a tsquery).
 */
export function loosePrefix(t: string): string | null {
  const f = foldText(t);
  if (f.length < TYPO_MIN_LENGTH || !/^[a-z0-9]+$/.test(f)) return null;
  const stem = f.replace(/(?:ing|es|ed|e|s)$/, "");
  return stem.length >= 4 ? stem : f;
}

/** The term in the TITLE, for the loose fallback's order: as a word, the start of one (loosePrefix) or spelled almost the same way. */
function titleWordCondition(t: string): Frag {
  const folded = foldText(t);
  let c = sql`pb_fold(j.title) ~ ${wordPattern(folded)}`;
  const stem = loosePrefix(t);
  if (stem) c = sql`${c} or pb_fold(j.title) ~ ${`\\m${stem}`} or pb_word_similarity(${folded}, pb_fold(j.title)) >= ${TYPO_TITLE_SIMILARITY}`;
  return sql`(${c})`;
}

/**
 * How much each search word counts in the loose fallback's order: words in the titles of fewer open
 * listings count more (inverse document frequency over titles, ln((N + 1) / (n + 1)) plus a little,
 * so a word in every title still counts). "finance officer" then puts finance jobs before the many
 * "… Officer" ones. One query over the open listings.
 */
async function looseWordWeights(terms: string[]): Promise<number[]> {
  if (!terms.length) return [];
  const counts = terms.map((t) => sql`(count(*) filter (where ${titleWordCondition(t)}))::int`).reduce((a, b) => sql`${a}, ${b}`);
  const [row] = await transaction(async (tx) => await tx<{ n: number; df: number[] }[]>`
    select count(*)::int as n, array[${counts}] as df from jobs j left join organizations o on o.id = j.organization_id where ${isOpen()}`);
  return row.df.map((df) => Math.log((row.n + 1) / (df + 1)) + 0.05);
}

/**
 * The loose fallback's "Best match" order: each word that matches adds its weight (looseWordWeights),
 * three times over when it is in the title.
 */
function looseRank(terms: string[], weights: number[]): Frag {
  return terms
    .map((t, i) => sql`((${titleWordCondition(t)})::int * 2 + (${looseWordCondition(t)})::int) * ${weights[i] ?? 1}::float8`)
    .reduce((a, b) => sql`${a} + ${b}`);
}

/** A plain word about the subject: not a duty station, an employer's name or a field abbreviation. */
function isTopicWord(t: string): boolean {
  const f = foldText(t);
  return /^[a-z0-9]+$/.test(f) && !placeVariants(t).length && !orgNamesForTerm(t).length && !ABBREVIATIONS[f];
}

function textCondition(q: string, mode: MatchMode): Frag {
  // Several keywords: a vacancy matching any of them, each keyword matched in full (all its words).
  const keywords = splitKeywords(q);
  if (keywords.length > 1) {
    const each = keywords.map((k) => textCondition(k, mode));
    return sql`(${each.reduce((a, b) => sql`${a} or ${b}`)})`;
  }
  if (mode === "any") {
    // Any of the words, each where it really appears: no similar spellings, so every result holds a search word.
    const loose = searchWords(q).map(wordCondition);
    return loose.length ? sql`(${loose.reduce((a, b) => sql`${a} or ${b}`)})` : sql`true`;
  }
  const terms = searchWords(q);
  // Two or more words about the subject (not places, employers or field abbreviations) are one
  // phrase: "information analyst" finds information analysts, not every text with both words.
  const topic = terms.filter((t) => isTopicWord(t));
  // A single topic word also finds its family in job titles ("analyst" → "Data Analysis Specialist").
  const withFamily = (t: string) => {
    const fam = isTopicWord(t) ? wordFamilyInTitle(foldText(t)) : null;
    return fam ? sql`(${wordCondition(t)} or ${fam})` : wordCondition(t);
  };
  const parts = topic.length >= 2
    ? [phraseCondition(topic.map(foldText)), ...terms.filter((t) => !isTopicWord(t)).map(wordCondition)]
    : terms.map(withFamily);
  if (!parts.length) return sql`true`;
  // Every term must match (wordCondition); each one decides for itself where it may match, so a
  // short word or an abbreviation is never found in running text through the back door.
  return sql`(${parts.reduce((a, b) => sql`${a} and ${b}`)})`;
}

/**
 * "Keywords in titles only": a keyword's words (all of them; any of them in the any-word fallback)
 * at the start of words of the title, accents and case ignored ("analyst" also finds "Analysts").
 * Several keywords: any of them. Added to the text condition, which ranks and checks spelling.
 */
function titleCondition(q: string, mode: MatchMode): Frag {
  const keywords = splitKeywords(q);
  const one = (k: string) => {
    const words = foldText(k).split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
    if (!words.length) return sql`true`;
    // The typed word as the start of a title word; its other forms whole ("program" never "Programmer").
    const each = words.map((w) => {
      const others = wordFamily(w).slice(1);
      return sql`pb_fold(j.title) ~ ${others.length ? `\\m(?:${w}|(?:${others.join("|")})\\M)` : `\\m${w}`}`;
    });
    return sql`(${each.reduce((a, b) => (mode === "any" ? sql`${a} or ${b}` : sql`${a} and ${b}`))})`;
  };
  const all = (keywords.length ? keywords : [q]).map(one);
  return sql`(${all.reduce((a, b) => sql`${a} or ${b}`)})`;
}

/**
 * The grade, or for a listing without one the grade group its title names (titleGradeGroup in
 * src/lib/grades.ts): "NO" for National Officer titles, "P" / "G" for IOM's "(P)" / "(G)" suffixes.
 * Used for the grade counts, so such a listing counts once, under its group.
 */
const gradeKey = () => sql`coalesce(j.grade, case
  when lower(j.title) ~ ${NATIONAL_OFFICER_TITLE_SQL} or j.title ~ ${NO_LEVEL_CAPS_SQL} then 'NO'
  when lower(j.title) ~ ${PROFESSIONAL_TITLE_SQL} then 'P'
  when lower(j.title) ~ ${GENERAL_SERVICE_TITLE_SQL} then 'G' end)`;

function gradeCondition(grade: string): Frag {
  const group = GRADE_GROUPS.find((g) => g.value === grade);
  if (group?.value === "SC") return sql`j.grade ~ '^(SB|SC|LICA|NPSA|IPSA|ICS)-'`;
  // A title naming the group counts as that group when no grade was parsed (titleGradeGroup in src/lib/grades.ts).
  if (group?.value === "NO" || group?.value === "P" || group?.value === "G") return sql`(${gradeKey()} = any(${[...group.grades, group.value]}))`;
  if (group) return sql`j.grade = any(${group.grades})`;
  // General Service grades are stored "G-4" (older listings "GS-4"): either spelling finds both.
  const gs = grade.match(/^GS?-([1-7])$/i);
  if (gs) return sql`j.grade = any(${[`G-${gs[1]}`, `GS-${gs[1]}`]})`;
  // Other organizations' own grades ("CF1–CF6"), as parseFilters reads them (upper case).
  return sql`upper(j.grade) = ${grade.toUpperCase()}`;
}

/**
 * A listing that doesn't state the detail a derived filter reads: no grade (nor a grade group in
 * its title, see gradeKey), no years of experience, no language besides English (required or
 * desirable), no contract type.
 */
const UNSTATED: Record<DerivedFilter, () => Frag> = {
  grade: () => sql`${gradeKey()} is null`,
  exp: () => sql`j.min_experience_years is null`,
  lang: () => sql`(coalesce(cardinality(j.languages), 0) = 0 and coalesce(cardinality(j.desirable_languages), 0) = 0)`,
  type: () => sql`j.job_type is null`,
  edu: () => sql`j.min_education is null`,
};

/** A location that says the post is remote or home-based (Postgres regex for the lower-cased location and city). */
const REMOTE_PLACE_SQL = "\\m(remote|home[- ]?based|work(ing)? from home|telework(ing)?|telecommut(e|ing)|teletravail|télétravail|teletrabajo)\\M";

/** Remote or home-based: the flag set at import, or a location that says so ("Home Based", "Remote", "Telework"). */
const remoteCondition = () => sql`(j.is_remote is true or lower(coalesce(j.location_text, '') || ' ' || coalesce(j.city, '')) ~ ${REMOTE_PLACE_SQL})`;

/** The SQL condition for each filter that is set, keyed by filter. */
function filterConditions(f: JobFilters, mode: MatchMode = "all"): Partial<Record<FilterKey, Frag>> {
  const c: Partial<Record<FilterKey, Frag>> = {};
  if (f.q) c.q = textCondition(f.q, mode);
  // Phrases in double quotes: the title holds the phrase, or the indexed text has its words in that order.
  if (c.q && f.exact?.length && mode === "all") {
    const phrases = f.exact.map((ph): Frag => sql`(pb_fold(j.title) ~ ${phrasePattern(ph)} or j.search_folded @@ phraseto_tsquery('simple', ${ph}))`).reduce((a, b) => sql`${a} and ${b}`);
    c.q = sql`(${c.q} and ${phrases})`;
  }
  // A filter read from the search words also matches a vacancy whose TITLE carries the word
  // ("kosovo" → "EULEX Kosovo…", "p3" → "Logistics Officer P3", "volunteer" → UN Volunteers posts).
  const titleHas = (pattern: string | null | undefined): Frag | null => (pattern ? sql`pb_fold(j.title) ~ ${pattern}` : null);
  const orTitle = (cond: Frag, extra: Frag | null) => (extra ? sql`(${cond} or ${extra})` : cond);
  if (f.org?.length) c.org = sql`o.slug = any(${f.org})`;
  // Left out: vacancies at these organizations (a vacancy without one stays).
  if (f.xorg?.length) c.xorg = sql`coalesce(o.slug, '') <> all(${f.xorg})`;
  if (f.xwhere?.length) {
    // Left out: vacancies only in these places, by the same rule as "where" (placeCondition: the vacancy's
    // country, or any country its location names). A vacancy that also names a place not left out stays
    // ("Nairobi, Kenya; Kampala, Uganda" with Kenya left out: it can still be done in Uganda). Remote and
    // home-based vacancies stay (they can usually be done from elsewhere), and so does a vacancy with no
    // known place: coalesce, as placeCondition is null without a country.
    const codes = [...new Set(f.xwhere.flatMap((x) => (x.startsWith("region-") ? regionBySlug(x.slice(7))?.codes ?? [] : countryBySlug(x)?.code ?? [])))];
    const others = COUNTRIES.map((k) => k.code).filter((k) => !codes.includes(k));
    if (codes.length) c.xwhere = sql`(${remoteCondition()} or not coalesce(${placeCondition(codes)}, false) or coalesce(${placeCondition(others)}, false))`;
  }
  if (f.country?.length || f.region?.length) {
    // Any of the chosen countries and regions (one "where" filter).
    const codes = [
      ...(f.country ?? []).flatMap((s) => countryBySlug(s)?.code ?? []),
      ...(f.region ?? []).flatMap((s) => regionBySlug(s)?.codes ?? []),
    ];
    // A country read from the words also matches a title naming it, with the same rule as the
    // location ("South Sudan" is not Sudan, "Papua New Guinea" is not Guinea).
    const titlePlace = f.fromWords?.country ? titleNamesCountries(codes) : f.fromWords?.region ? titleHas(phrasePattern(f.fromWords.region)) : null;
    c.where = orTitle(codes.length ? placeCondition([...new Set(codes)]) : sql`false`, titlePlace);
  }
  // With `unstated`, each derived filter also matches listings that don't state the detail (UNSTATED).
  const orUnstated = (k: DerivedFilter, cond: Frag) => (f.unstated ? sql`(${cond} or ${UNSTATED[k]()})` : cond);
  if (f.grade?.length) c.grade = orUnstated("grade", orTitle(sql`(${f.grade.map(gradeCondition).reduce((a, b) => sql`${a} or ${b}`)})`, titleHas(f.fromWords?.grade ? gradeTitlePattern(f.fromWords.grade) : null)));
  if (f.orgtype?.length) c.orgtype = sql`o.org_type = any(${f.orgtype.map((v) => ORG_TYPES.find((o) => o.value === v)?.type ?? "--")})`;
  // A language read from the words ("russian") also matches a vacancy whose full text names it.
  const langInText = f.fromWords?.lang ? sql`j.search_full @@ plainto_tsquery('simple', ${foldText(f.fromWords.lang)})` : null;
  if (f.lang?.length) c.lang = orUnstated("lang", orTitle(sql`j.languages && ${f.lang}::text[]`, langInText));
  if (f.exp?.length) {
    const bands = f.exp.flatMap((v) => EXPERIENCE_BANDS.find((b) => b.value === v) ?? []);
    const any = bands.map((b): Frag => sql`j.min_experience_years between ${b.min} and ${b.max}`).reduce((a, b) => sql`${a} or ${b}`, sql`false`);
    c.exp = orUnstated("exp", sql`(${any})`);
  }  if (f.edu?.length) {
    const levels = f.edu.flatMap((v) => EDUCATION_OPTIONS.find((o) => o.value === v)?.level ?? []);
    c.edu = orUnstated("edu", sql`j.min_education = any(${levels})`);
  }

  if (f.category?.length) c.category = sql`j.category = any(${f.category})`;
  if (f.remote) c.remote = remoteCondition();
  if (f.type?.length) {
    // The contract word as a whole word ("intern", "interns", "internship"), never the start of
    // another word ("International").
    const typeWord = typeTitlePattern(f.fromWords?.type);
    c.type = orUnstated("type", orTitle(sql`j.job_type = any(${f.type})`, typeWord ? sql`(pb_fold(j.title) ~ ${typeWord} or pb_fold(o.name) ~ ${typeWord})` : null));
  }
  if (f.posted) c.posted = sql`coalesce(j.published_at, j.first_seen_at) >= now() - make_interval(days => ${Number(f.posted)})`;
  if (f.closing) c.closing = sql`j.deadline is not null and j.deadline <= (now() at time zone ${OPEN_DAY_ZONE})::date + ${Number(f.closing)}::int`;
  // Same rule as isLocalOnly() in src/lib/grades.ts: the parsed grade, or words in the title.
  if (f.hidelocal) c.hidelocal = sql`(coalesce(j.grade, '') !~ ${LOCAL_ONLY_GRADE_SQL} and lower(j.title) !~ ${LOCAL_ONLY_TITLE_SQL} and j.title !~ ${NO_LEVEL_CAPS_SQL} and not coalesce(j.local_only, false))`;
  // Internships and traineeships: the contract type, or the word in the (folded) title. Whole words only, so
  // "International" and "Internal" stay; "stage"/"stagiaire" and "pasantía" for French and Spanish titles.
  if (f.intitle && f.q) c.intitle = titleCondition(f.q, mode);
  if (f.hideintern) c.hideintern = sql`(coalesce(j.job_type, '') not in ('Internship', 'Traineeship') and pb_fold(j.title) !~ ${INTERN_TITLE})`;
  if (f.hideconsult) c.hideconsult = sql`(coalesce(j.job_type, '') <> 'Consultancy' and pb_fold(j.title) !~ ${CONSULT_TITLE})`;
  if (f.hidevol) c.hidevol = sql`(coalesce(j.job_type, '') <> 'Volunteer' and pb_fold(j.title) !~ ${VOLUNTEER_TITLE})`;
  if (f.hidesecond) c.hidesecond = sql`(pb_fold(j.title) !~ ${SECONDMENT_TITLE})`;
  return c;
}

// The title-word patterns live in src/lib/title-patterns.ts (no database code), so the browser can use them too.
export { CONSULT_TITLE, INTERN_TITLE, SECONDMENT_TITLE, VOLUNTEER_TITLE } from "@/lib/title-patterns";
import { CONSULT_TITLE, INTERN_TITLE, SECONDMENT_TITLE, VOLUNTEER_TITLE } from "@/lib/title-patterns";

/**
 * Which vacancies a member's CV is matched against (src/lib/matching/run.ts), from their saved searches
 * (read like the alerts read them, so a place typed as a search word counts):
 * - places: the places their searches name (countries, regions, "remote only"), all of them together; a search
 *   without a place doesn't widen this, and with no place in any search (or `anywhere`) it is worldwide;
 * - Hide choices (local-only posts, internships, consultancies, volunteer posts, secondments) that every search makes;
 * - local-only and nationals-only posts only in a country a search names by name: elsewhere the member is
 *   almost never eligible, so such a post is noise however well it fits.
 */
export function cvMatchScope(input: JobFilters[], anywhere: boolean): Frag {
  // Read like the alerts read them: a place or "remote" typed as a search word ("data officer kenya") counts.
  const searches = input.map(withSearchIntent);
  const conds = searches.map((f) => filterConditions(f));
  let w: Frag = sql`true`;
  const places = conds.flatMap((c): Frag[] => (c.where && c.remote ? [sql`(${c.where} and ${c.remote})`] : c.where ? [c.where] : c.remote ? [c.remote] : []));
  if (!anywhere && places.length) w = sql`${w} and (${places.reduce((a, b) => sql`${a} or ${b}`)})`;
  for (const k of ["hidelocal", "hideintern", "hideconsult", "hidevol", "hidesecond"] as const) {
    const cond = conds[0]?.[k];
    if (cond && conds.every((c) => c[k])) w = sql`${w} and ${cond}`;
  }
  const countries = [...new Set(searches.flatMap((f) => (f.country ?? []).flatMap((s) => countryBySlug(s)?.code ?? [])))];
  const notLocal = filterConditions({ hidelocal: true }).hidelocal!;
  return sql`${w} and (${notLocal}${countries.length ? sql` or ${placeCondition(countries)}` : sql``})`;
}

/** Open listings plus the alert-only limits (never set from the URL). */
function baseCondition(f: JobFilters): Frag {
  let w = isListed();
  if (f.listedAfter) w = sql`${w} and coalesce(j.listed_at, j.first_seen_at) > ${f.listedAfter}`;
  if (f.listedUntil) w = sql`${w} and coalesce(j.listed_at, j.first_seen_at) <= ${f.listedUntil}`;
  if (f.excludeDemo) w = sql`${w} and not j.is_demo`;
  if (f.topicOnly && f.q) w = sql`${w} and ${topicInTitleOrSummary(f.q)}`;
  return w;
}

function whereFor(f: JobFilters, mode: MatchMode = "all") {
  return Object.values(filterConditions(f, mode)).reduce<Frag>((w, c) => sql`${w} and ${c}`, baseCondition(f));
}

/**
 * Search results. With `looseFallback` (the jobs pages, never the email alerts), a search of several
 * words that matches nothing is run again matching ANY of the words; `matchMode` then says "any" so
 * the page can say so.
 */
export async function searchJobs(input: JobFilters, pageSize: number = LISTING_SETTINGS.pageSize, opts: { looseFallback?: boolean } = {}) {
  const f = withSearchIntent(input);
  const page = f.page ?? 1;
  const fromTitle = fromWordsInTitle(f);
  const sort = f.sort ?? (f.q || fromTitle ? "relevance" : "newest");
  const run = async (mode: MatchMode) => {
    const where = whereFor(f, mode);
    const terms = f.q ? searchWords(f.q) : [];
    const looseOrder = sort === "relevance" && mode === "any" && terms.length > 0;
    // Best match: results whose title holds the search's subject first (the rest are marked as mentioning it).
    const titleHit = sort === "relevance" && f.q ? topicInTitle(f.q) : null;
    const weights = looseOrder ? await looseWordWeights(terms) : [];
    const order =
      sort === "deadline" ? sql`j.deadline asc nulls last, coalesce(j.published_at, j.first_seen_at) desc, j.id desc` :
      looseOrder && f.q
        ? sql`(${looseRank(terms, weights)}) desc, ts_rank(j.search_folded, ${rankQuery(f.q)}) desc, coalesce(j.published_at, j.first_seen_at) desc, j.id desc` :
      sort === "relevance" && f.q ? sql`${titleHit ? sql`${titleHit} desc, ` : sql``}${titleBoost(f.q)} desc, ${titleWordHits(f.q)} desc, ${fromTitle ? sql`${fromTitle} desc, ` : sql``}ts_rank(j.search_folded, ${rankQuery(f.q)}) desc, coalesce(j.published_at, j.first_seen_at) desc, j.id desc` :
      // Every word was read as a filter ("consultant", "p3 kenya"): titles holding those words first.
      sort === "relevance" && fromTitle ? sql`${fromTitle} desc, coalesce(j.published_at, j.first_seen_at) desc, j.id desc` :
      sql`coalesce(j.published_at, j.first_seen_at) desc, j.id desc`;
    // Each in its own short transaction, which carries the statement time limit (see
    // transaction() in src/lib/db.ts); two of them, so the queries still run side by side.
    const [items, [{ count }]] = await Promise.all([
      transaction(async (tx) => await tx<JobListItem[]>`
        select ${listColumns()}${titleHit && !looseOrder ? sql`, ${titleHit} as title_match` : sql``}
        from jobs j left join organizations o on o.id = j.organization_id
        where ${where}
        order by ${order}
        limit ${pageSize} offset ${(page - 1) * pageSize}`),
      transaction(async (tx) => await tx<{ count: number }[]>`select count(*)::int as count from jobs j left join organizations o on o.id = j.organization_id where ${where}`),
    ]);
    return { items, total: Number(count) };
  };
  let matchMode: MatchMode = "all";
  let res = await run("all");
  if (opts.looseFallback && wantsLooseMatch(f.q, res.total)) {
    const loose = await run("any");
    if (loose.total > 0) {
      res = loose;
      matchMode = "any";
    }
  }
  return { ...res, page, pageSize, pages: Math.max(1, Math.ceil(res.total / pageSize)), sort, matchMode };
}

/**
 * Vacancies these filters matched that were listed in the window and have closed since (the weekly
 * email's "N closed before this email"). Counted carefully, so the email never overstates: only
 * vacancies that were shown on the site (listed_at) while still open, whose published closing date
 * has passed, one per title, organization and closing date, and not one that is open again as a
 * new copy. Returns one key per vacancy (at most 200), so several searches can be counted without repeats.
 */
export async function closedMatches(input: JobFilters, listedAfter: Date, listedUntil: Date): Promise<string[]> {
  const f = withSearchIntent(input);
  const today = sql`(now() at time zone ${OPEN_DAY_ZONE})::date`;
  const where = Object.values(filterConditions(f, "all")).reduce<Frag>((w, c) => sql`${w} and ${c}`, sql`
    j.status in ('active', 'expired') and not j.held and not j.is_demo
    and j.listed_at > ${listedAfter} and j.listed_at <= ${listedUntil}
    and j.deadline is not null and j.deadline < ${today} and j.deadline >= (j.listed_at at time zone 'utc')::date
    and not exists (
      select 1 from jobs d
      where d.id <> j.id and d.status = 'active' and not d.held and (d.deadline is null or d.deadline >= ${today})
        and lower(btrim(d.title)) = lower(btrim(j.title))
        and d.organization_id is not distinct from j.organization_id)`);
  const rows = await transaction(async (tx) => await tx<{ key: string }[]>`
    select lower(btrim(j.title)) || '|' || coalesce(j.organization_id::text, '') || '|' || j.deadline::text as key
    from jobs j left join organizations o on o.id = j.organization_id
    where ${where}
    group by lower(btrim(j.title)), j.organization_id, j.deadline
    limit 200`);
  return rows.map((r) => r.key);
}

/** The ids of the listings these filters match, newest first, at most `limit` (the free CV check compares a CV with them). */
export async function searchJobIds(input: JobFilters, limit: number): Promise<number[]> {
  const where = whereFor(withSearchIntent({ ...input, excludeDemo: true }), "all");
  const rows = await transaction(async (tx) => await tx<{ id: number }[]>`
    select j.id::int as id from jobs j left join organizations o on o.id = j.organization_id
    where ${where}
    order by coalesce(j.published_at, j.first_seen_at) desc, j.id desc
    limit ${limit}`);
  return rows.map((r) => r.id);
}

/**
 * How many listings these filters match, with the match mode the results used (see searchJobs).
 * For "{N} more don't state one": the same filters with `unstated`, less the results shown.
 */
export async function countJobs(input: JobFilters, mode: MatchMode = "all"): Promise<number> {
  const where = whereFor(withSearchIntent(input), mode);
  const [r] = await transaction(async (tx) => await tx<{ n: number }[]>`select count(*)::int as n from jobs j left join organizations o on o.id = j.organization_id where ${where}`);
  return r.n;
}

/** How many of a search's results have a published closing date (for "8 of these 36 have a closing date"). */
export async function countDated(input: JobFilters, mode: MatchMode = "all"): Promise<number> {
  const where = whereFor(withSearchIntent(input), mode);
  const [r] = await transaction(async (tx) => await tx<{ n: number }[]>`select count(*)::int as n from jobs j left join organizations o on o.id = j.organization_id where ${where} and j.deadline is not null`);
  return r.n;
}

/**
 * Premium's deadline reminders: per subscriber, the vacancies they saved (saved_jobs) that are still
 * listed, close between today (UTC) and `days` days ahead, haven't been reminded of yet, and aren't
 * marked applied or further. Soonest first. `subscriberIds` null: every subscriber.
 */
export async function savedJobsClosingSoon(subscriberIds: number[] | null, days: number): Promise<Map<number, JobListItem[]>> {
  const rows = await sql<(JobListItem & { subscriber_id: number })[]>`
    select sj.subscriber_id::int as subscriber_id, ${listColumns()}
    from saved_jobs sj join jobs j on j.id = sj.job_id left join organizations o on o.id = j.organization_id
    where ${subscriberIds ? sql`sj.subscriber_id = any(${subscriberIds}) and` : sql``}
      sj.reminded_at is null and coalesce(sj.stage, 'saved') = 'saved'
      and ${isListed()} and not j.is_demo
      and j.deadline is not null and j.deadline <= (now() at time zone ${OPEN_DAY_ZONE})::date + ${days}::int
    order by j.deadline asc, j.id`;
  const out = new Map<number, JobListItem[]>();
  for (const { subscriber_id, ...job } of rows) {
    if (!out.has(subscriber_id)) out.set(subscriber_id, []);
    out.get(subscriber_id)!.push(job as JobListItem);
  }
  return out;
}

export type CvMatchedJob = JobListItem & { match_score: number; match_reasons: Reason[] };

/**
 * Open vacancies matched to a subscriber's CV by AI (cv_matches, written by src/lib/matching/run.ts),
 * best first.
 */
export async function cvMatchedJobs(subscriberId: number, opts: { limit: number; minScore: number; excludeDemo?: boolean; /** For an alert: not what an email has listed already, nor what the member has applied to. */ toEmail?: boolean; /** Only matches made since then (not those of a CV replaced since). */ computedSince?: Date }): Promise<CvMatchedJob[]> {
  return await sql<CvMatchedJob[]>`
    select ${listColumns()}, m.score::int as match_score, m.reasons as match_reasons
    from cv_matches m
    join jobs j on j.id = m.job_id
    left join organizations o on o.id = j.organization_id
    where m.subscriber_id = ${subscriberId} and m.score >= ${opts.minScore} and ${isListed()}
      -- Matching is by AI only, with consent: older matches of a CV without it aren't shown or emailed.
      and exists (select 1 from subscriber_cvs c where c.subscriber_id = m.subscriber_id and c.ai_consent_at is not null)
      ${opts.excludeDemo ? sql`and not j.is_demo` : sql``}
      ${opts.toEmail ? sql`
        and not exists (select 1 from alert_jobs_sent a where a.subscriber_id = m.subscriber_id and a.job_id = m.job_id)
        and not exists (select 1 from saved_jobs s where s.subscriber_id = m.subscriber_id and s.job_id = m.job_id and coalesce(s.stage, 'saved') <> 'saved')` : sql``}
      ${opts.computedSince ? sql`and m.computed_at >= ${opts.computedSince}` : sql``}
    order by m.score desc, coalesce(j.published_at, j.first_seen_at) desc, j.id desc
    limit ${opts.limit}`;
}

/** Words of the category names and keywords: always offered as "Did you mean …?" even when no open title has them. */
const CATEGORY_VOCABULARY = [...new Set(ALL_CATEGORIES.flatMap((c) => [c.name, ...c.keywords])
  .flatMap((s) => foldText(s.replace(/\*/g, "")).split(/[^a-z0-9]+/))
  .filter((w) => w.length >= TYPO_MIN_LENGTH))];

/**
 * pg_trgm's trigrams of one word of letters and digits: the word padded with two spaces in front
 * and one behind, every run of three characters, each once. Pure, so it is unit-tested.
 */
export function wordTrigrams(word: string): Set<string> {
  const padded = `  ${word.toLowerCase()} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  return out;
}

/**
 * pg_trgm's similarity() of two trigram sets: shared trigrams over all distinct trigrams (0 to 1).
 * For words of letters and digits it is exactly what the database computes. Pure, so it is unit-tested.
 */
export function trigramSimilarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

/** The words "Did you mean …?" corrects towards, with their trigrams, and in how many open titles each is. */
type Vocabulary = { words: Set<string>; trigrams: { word: string; grams: Set<string> }[]; titles: Map<string, number> };

/** How long one server instance keeps the vocabulary before reading it again (new listings add words). */
export const SUGGESTION_VOCABULARY_TTL_MS = 10 * 60_000;
let vocabulary: { at: number; value: Promise<Vocabulary> } | null = null;

/**
 * The words of every open listing's title plus the category vocabulary (TYPO_MIN_LENGTH - 1 letters
 * or more), read with ONE query and kept in memory for SUGGESTION_VOCABULARY_TTL_MS per server
 * instance, so a search that finds nothing costs no scan of the open listings. Calls at the same
 * moment share one read; a failed read isn't kept.
 */
function suggestionVocabulary(now = Date.now()): Promise<Vocabulary> {
  if (vocabulary && now - vocabulary.at < SUGGESTION_VOCABULARY_TTL_MS) return vocabulary.value;
  const value = (async () => {
    const rows = await transaction(async (tx) => await tx<{ w: string; n: number }[]>`
      select w, count(distinct id)::int as n from (
        select j.id, regexp_split_to_table(pb_fold(j.title), '[^a-z0-9]+') as w from jobs j where ${isOpen()}
      ) x where length(w) >= ${TYPO_MIN_LENGTH - 1} group by w`);
    const words = new Set([...rows.map((r) => r.w), ...CATEGORY_VOCABULARY.filter((w) => w.length >= TYPO_MIN_LENGTH - 1)]);
    return { words, trigrams: [...words].map((word) => ({ word, grams: wordTrigrams(word) })), titles: new Map(rows.map((r) => [r.w, r.n])) };
  })();
  const entry = { at: now, value };
  vocabulary = entry;
  value.catch(() => { if (vocabulary === entry) vocabulary = null; });
  return value;
}

/** Forgets the cached vocabulary (tests, after changing the listings). */
export function resetSuggestionVocabulary(): void {
  vocabulary = null;
}

/**
 * "Did you mean …?" for a search that matched nothing exactly: each word of the search (of
 * TYPO_MIN_LENGTH letters or more) that is not a word of any open listing's title or of the
 * category vocabulary is replaced by the closest such word (pg_trgm's similarity, computed here
 * over the cached vocabulary; ties go to the alphabetically first word). Returns the corrected
 * search, or null when nothing close was found.
 */
/** Does any open vacancy's title or text hold this word? */
async function anyJobHas(term: string): Promise<boolean> {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from (select 1 from jobs j where ${isListed()} and j.search_full @@ plainto_tsquery('simple', ${term}) limit 1) x`;
  return r.n > 0;
}

/**
 * Spanish and French words for fields of work, with the English words vacancies use (folded, no
 * accents). Only for "Did you mean": a search never matches a vacancy that doesn't hold its word.
 */
const TRANSLATIONS: Record<string, string[]> = {
  agua: ["water", "wash"], saneamiento: ["sanitation", "wash"], higiene: ["hygiene", "wash"], eau: ["water", "wash"], assainissement: ["sanitation", "wash"],
  ingeniero: ["engineer"], ingeniera: ["engineer"], ingenieur: ["engineer"], ingenieria: ["engineering"],
  salud: ["health"], sante: ["health"], medico: ["doctor", "medical"], medecin: ["doctor", "medical"], enfermera: ["nurse"], enfermero: ["nurse"], infirmier: ["nurse"],
  finanzas: ["finance"], contable: ["accountant", "finance"], comptable: ["accountant", "finance"], contabilidad: ["accounting"], comptabilite: ["accounting"],
  educacion: ["education"], education: ["education"], proteccion: ["protection"], protection: ["protection"],
  logistica: ["logistics"], logistique: ["logistics"], adquisiciones: ["procurement"], compras: ["procurement"], achats: ["procurement"],
  comunicacion: ["communications", "communication"], communication: ["communications"], recursos: ["resources"], humanos: ["human"],
  pasante: ["intern", "internship"], pasantia: ["internship"], practicas: ["internship"], stagiaire: ["intern"], stage: ["internship"],
  consultor: ["consultant"], consultora: ["consultant"], consultoria: ["consultancy"],
  seguridad: ["security"], securite: ["security"], alimentaria: ["food"], nutricion: ["nutrition"], genero: ["gender"], genre: ["gender"],
  migracion: ["migration"], refugiados: ["refugee", "refugees"], refugies: ["refugee", "refugees"], derechos: ["rights"], droits: ["rights"],
  monitoreo: ["monitoring"], evaluacion: ["evaluation"], suivi: ["monitoring"], evaluation: ["evaluation"],
  datos: ["data"], donnees: ["data"], informatica: ["it"], clima: ["climate"], climat: ["climate"], medio: ["environment"], ambiente: ["environment"], environnement: ["environment"],
  asistente: ["assistant"], coordinador: ["coordinator"], coordinadora: ["coordinator"], coordonnateur: ["coordinator"], especialista: ["specialist"], specialiste: ["specialist"],
  sanitario: ["sanitation", "wash"], sanitaria: ["sanitation", "wash"], potable: ["water"],
  publica: ["public"], publico: ["public"], publique: ["public"], alimentaire: ["food"], alimentos: ["food"],
  oficial: ["officer"], responsable: ["manager", "officer"], gerente: ["manager"], director: ["director"], directeur: ["director"],
};

/**
 * Edit distance between two words, counting a swap of two neighbouring letters as one edit
 * (optimal string alignment). Pure, so it is unit-tested.
 */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** A word in at most this many open titles may be a misspelling of a common one ("progamme" → "programme"). */
const RARE_TITLE_WORD_MAX = 3;
/** …and the common word must be in this many times as many titles (and in RARE_SUGGEST_MIN or more). */
const RARE_SUGGEST_RATIO = 5;
const RARE_SUGGEST_MIN = 5;

/**
 * The best-known word a rare search word is probably a misspelling of, from the cached vocabulary:
 * at most two edits away (editDistance), alike (trigram similarity 0.45 or more), in far more open
 * titles, and not another form of the same word ("economist"/"economic", "advisor"/"advisory" share
 * their start, so neither is offered for the other). Pure apart from the vocabulary, so it is unit-tested.
 */
export function commonSpelling(term: string, titles: Map<string, number>, vocab: { word: string; grams: Set<string> }[]): string | null {
  const n = titles.get(term) ?? 0;
  if (n > RARE_TITLE_WORD_MAX || term.length < TYPO_MIN_LENGTH || !/^[a-z]+$/.test(term)) return null;
  const grams = wordTrigrams(term);
  let best: { word: string; score: number; count: number } | null = null;
  for (const v of vocab) {
    const count = titles.get(v.word) ?? 0;
    if (v.word === term || count < Math.max(RARE_SUGGEST_MIN, RARE_SUGGEST_RATIO * n)) continue;
    const score = trigramSimilarity(grams, v.grams);
    if (score < 0.45 || editDistance(term, v.word) > 2) continue;
    let prefix = 0;
    while (prefix < term.length && term[prefix] === v.word[prefix]) prefix++;
    if (prefix >= Math.min(term.length, v.word.length) - 3) continue;
    if (wordFamily(term).includes(v.word) || singular(v.word) === singular(term)) continue;
    if (!best || score > best.score || (score === best.score && count > best.count)) best = { word: v.word, score, count };
  }
  return best?.word ?? null;
}

/**
 * "Did you mean …?" for a search that found a few vacancies only because a word is misspelled the
 * same way in them ("progamme"): the search with each rare word replaced by its common spelling
 * (commonSpelling), or null. The page shows it only when that search finds far more.
 */
export async function rareWordSuggestion(q: string | undefined): Promise<{ q: string; words: string[] } | null> {
  const text = q ? interpretQuery(q).text : null;
  if (!q || !text || splitKeywords(q).length > 1) return null;
  const vocab = await suggestionVocabulary();
  let out = q;
  const words: string[] = [];
  for (const term of new Set(searchWords(text).map(foldText))) {
    if (placeVariants(term).length || orgNamesForTerm(term).length || TRANSLATIONS[term]) continue;
    const better = commonSpelling(term, vocab.titles, vocab.trigrams);
    if (!better) continue;
    const next = out.replace(/[\p{L}\p{N}]+/gu, (w) => (foldText(w) === term ? better : w));
    if (next !== out) {
      out = next;
      words.push(better);
    }
  }
  return words.length ? { q: out, words } : null;
}

export async function searchSuggestion(q: string | undefined): Promise<{ q: string; words: string[] } | null> {
  const text = q ? interpretQuery(q).text : null;
  if (!q || !text) return null;
  const terms = [...new Set(searchWords(text).map(foldText).filter((t) => t.length >= TYPO_MIN_LENGTH && /^[a-z0-9]+$/.test(t)))];
  if (!terms.length) return null;
  const vocab = await suggestionVocabulary();
  let out = q;
  const words: string[] = [];
  let translated = false;
  // When a word is translated, the others are left as typed (or dropped below), never "corrected" into a mix ("engineer sanitaria").
  const translating = (await Promise.all(terms.map(async (t) => Boolean(TRANSLATIONS[t]) && !(await anyJobHas(t))))).some(Boolean);
  for (const term of terms) {
    // A place's name is never "corrected" ("geneva" is not a typo of "genes").
    if (placeVariants(term).length) continue;
    // A Spanish or French word with no vacancy holding it: the English word the vacancies use ("saneamiento" → "sanitation").
    // Checked before the known words, which hold the category vocabulary in several languages.
    // Once one word is translated, every word with a translation is ("ingeniero sanitario" → "engineer sanitation", never "engineer sanitario").
    const english = TRANSLATIONS[term] && (translating || !(await anyJobHas(term))) ? TRANSLATIONS[term].find((w) => vocab.words.has(w)) : undefined;
    if (!english && (vocab.words.has(term) || translating)) continue;
    const grams = wordTrigrams(term);
    let best: string | null = english ?? null;
    let bestScore = 0;
    for (const v of english ? [] : vocab.trigrams) {
      const score = trigramSimilarity(grams, v.grams);
      if (score < TYPO_SUGGEST_SIMILARITY) continue;
      if (score > bestScore || (score === bestScore && best !== null && v.word < best)) {
        best = v.word;
        bestScore = score;
      }
    }
    if (!best || best === term) continue;
    if (english) translated = true;
    // Word by word, compared folded: "protección" is the term "proteccion".
    const swap = best;
    const next = out.replace(/[\p{L}\p{N}]+/gu, (w) => (foldText(w) === term ? swap : w));
    if (next !== out) {
      out = next;
      words.push(best);
    }
  }
  // A translated search keeps only words vacancies hold: "agua saneamiento" → "sanitation", not "agua sanitation",
  // which would find nothing again (results hold every word).
  if (translated) {
    const keep = await Promise.all(out.split(/\s+/).map(async (w) => {
      const f = foldText(w).replace(/[^a-z0-9]/g, "");
      return !f || vocab.words.has(f) || words.includes(w) || (await anyJobHas(f)) ? w : null;
    }));
    const kept = keep.filter((w): w is string => w !== null).join(" ").trim();
    if (kept) out = kept;
  }
  return words.length ? { q: out, words } : null;
}

/**
 * The newest open listings ("Recently posted" on the home page, the alert example, the fallback
 * under empty results), picked and returned purely newest first (posting date, or first seen when
 * the source gives none), so a list headed "Recently posted" is literally that.
 */
export async function latestJobs(limit = 8) {
  return sql<JobListItem[]>`
    select ${listColumns()} from jobs j left join organizations o on o.id = j.organization_id
    where ${isListed()}
    order by coalesce(j.published_at, j.first_seen_at) desc, j.id desc
    limit ${limit}`;
}

/** Listings newest first (posting date, or first seen when the source gives none; then the newer id). */
export function newestFirst<T extends { id: number; published_at: Date | null; first_seen_at: Date }>(jobs: T[]): T[] {
  const at = (j: T) => new Date(j.published_at ?? j.first_seen_at).getTime();
  return jobs.sort((a, b) => at(b) - at(a) || b.id - a.id);
}

export type WeekInReview = {
  /** Open listings (no demo data) posted in the past 7 days: the same rule as the "Posted: past week" filter. */
  total: number;
  /** The same, by organization type (ORG_TYPES type names), largest first. */
  types: { type: string; count: number }[];
  /** The three organizations with the most of them. */
  orgs: { slug: string; name: string; short_name: string | null; count: number }[];
};

/**
 * Counts for "This week in international jobs" on the home page, computed from the open listings
 * posted in the past 7 days (coalesce(published_at, first_seen_at), as the posted=7 filter, so each
 * number matches the page it links to). Demo listings are left out.
 */
export async function weekInReview(): Promise<WeekInReview> {
  const [r] = await transaction(async (tx) => await tx<{ total: number; types: { k: string; n: number }[]; orgs: { slug: string; name: string; short_name: string | null; n: number }[] }[]>`
    with recent as materialized (
      select o.org_type, o.slug, o.name, o.short_name
      from jobs j left join organizations o on o.id = j.organization_id
      where ${isListed()} and not j.is_demo and coalesce(j.published_at, j.first_seen_at) >= now() - make_interval(days => 7)
    )
    select
      (select count(*)::int from recent) as total,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by n desc, k), '[]'::json)
         from (select org_type as k, count(*)::int as n from recent where org_type is not null group by 1) x) as types,
      (select coalesce(json_agg(json_build_object('slug', slug, 'name', name, 'short_name', short_name, 'n', n) order by n desc, name), '[]'::json)
         from (select slug, min(name) as name, min(short_name) as short_name, count(*)::int as n from recent where slug is not null
               group by 1 order by count(*) desc, min(name) limit 3) x) as orgs`);
  return {
    total: r.total,
    types: r.types.map((t) => ({ type: t.k, count: t.n })),
    orgs: r.orgs.map((o) => ({ slug: o.slug, name: o.name, short_name: o.short_name, count: o.n })),
  };
}

/** Open jobs with the nearest published closing dates (from today). */
export async function closingSoonJobs(limit = 6) {
  return sql<JobListItem[]>`
    select ${listColumns()} from jobs j left join organizations o on o.id = j.organization_id
    where ${isListed()} and j.deadline is not null and j.deadline <= (now() at time zone ${OPEN_DAY_ZONE})::date + 14
    order by j.deadline asc, coalesce(j.published_at, j.first_seen_at) desc, j.id desc limit ${limit}`;
}

export async function getJob(id: number): Promise<JobDetail | null> {
  const rows = await sql<JobDetail[]>`
    select ${listColumns()}, j.desirable_languages, j.summary, j.description_html, j.content_policy, j.apply_host, j.reference,
           to_jsonb(j)->>'page_html' as page_html, -- null in the minutes before migration 071 is applied
           j.updated_at, j.last_seen_at, j.held
    from jobs j left join organizations o on o.id = j.organization_id
    where j.id = ${id}`;
  const job = rows[0];
  if (!job) return null;
  // Listings imported before a job board's words were removed at import (src/lib/board-text.ts).
  if (job.description_html) job.description_html = stripBoardText(job.description_html) || null;
  job.sources = await sql<JobDetail["sources"]>`
    select s.source_title, f.name as feed_name, s.item_url from job_sources s join feeds f on f.id = s.feed_id
    where s.job_id = ${id} order by s.first_seen_at`;
  return job;
}

/** Which of these ids are open listings now (any number of ids; the header's saved count). */
export async function openIds(ids: number[]): Promise<Set<number>> {
  const list = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0 && n < 1e12))];
  if (!list.length) return new Set();
  const rows = await sql<{ id: number }[]>`select j.id::int as id from jobs j where ${isOpen()} and j.id = any(${list})`;
  return new Set(rows.map((r) => r.id));
}

/** The open listings among these ids (the shortlist on /saved; at most 100). */
export async function openJobsByIds(ids: number[]): Promise<JobListItem[]> {
  // At most 12 digits (see parseId in src/lib/site.ts): a larger number would overflow bigint and fail the query.
  const list = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0 && n < 1e12))].slice(0, 100);
  if (!list.length) return [];
  return sql<JobListItem[]>`
    select ${listColumns()} from jobs j left join organizations o on o.id = j.organization_id
    where ${isOpen()} and j.id = any(${list})`;
}

/** Open listings at the same organization or in the same category, the organization's first (the closed-vacancy page). Demo listings only for a demo vacancy. */
export async function similarJobs(job: JobDetail, limit = 4) {
  return sql<JobListItem[]>`
    select ${listColumns()} from jobs j left join organizations o on o.id = j.organization_id
    where ${isListed()} and j.id <> ${job.id} and (j.category = ${job.category} or o.slug = ${job.org_slug ?? "--"})
      and (not j.is_demo or ${job.is_demo})
    order by (o.slug = ${job.org_slug ?? "--"}) desc nulls last, coalesce(j.published_at, j.first_seen_at) desc, j.id desc limit ${limit}`;
}

/**
 * "More in {category}" on a job page: other open listings in the same category at OTHER
 * organizations (the page links to the organization's own other vacancies instead), those in the
 * same grade group (gradeGroupOf: "P", "EU AD"…) first, then those in the same world region, then
 * the newest. None for the catch-all "Other" category.
 */
export async function moreInCategory(job: Pick<JobDetail, "id" | "category" | "org_slug" | "grade" | "title" | "country_code">, limit = 4) {
  if (job.category === "other") return [];
  const group = gradeGroupOf(job.grade ?? titleGradeGroup(job.title) ?? "");
  const groupGrades = group ? [...(GRADE_GROUPS.find((g) => g.value === group)?.grades ?? []), group] : [];
  const sameGroup = group === "SC" ? sql`coalesce(j.grade, '') ~ '^(SB|SC|LICA|NPSA|IPSA|ICS)-'` : groupGrades.length ? sql`${gradeKey()} = any(${groupGrades})` : sql`false::boolean`; // a bare "false" in ORDER BY is an error in Postgres
  const region = regionOf(job.country_code)?.codes ?? [];
  return sql<JobListItem[]>`
    select ${listColumns()} from jobs j left join organizations o on o.id = j.organization_id
    where ${isListed()} and j.id <> ${job.id} and j.category = ${job.category} and o.slug is distinct from ${job.org_slug ?? null}
    order by (${sameGroup}) desc, (j.country_code = any(${region})) desc nulls last, coalesce(j.published_at, j.first_seen_at) desc, j.id desc
    limit ${limit}`;
}

// ── Facets & stats ───────────────────────────────────────────

export async function organizationFacets(limit = 500, includeDemo = true) {
  return sql<{ slug: string; name: string; short_name: string | null; org_type: string | null; logo: string | null; count: number }[]>`
    select o.slug, o.name, o.short_name, o.org_type, case when o.logo is not null and not ${logoProtectedSql("o")} then o.slug end as logo, count(*)::int as count
    from jobs j join organizations o on o.id = j.organization_id
    where ${isListed()} and (${includeDemo} or not j.is_demo) group by o.id order by count(*) desc, o.name limit ${limit}`;
}

/**
 * Every organization that has had a listing (for the alert sign-up's picker: an alert is about
 * vacancies still to come, so one with nothing open today can be followed too). Open counts first.
 */
export async function alertOrganizations() {
  return sql<{ slug: string; name: string; count: number }[]>`
    select o.slug, o.name, count(j.id) filter (where ${isListed()} and not j.is_demo)::int as count
    from organizations o join jobs j on j.organization_id = o.id
    where not j.is_demo
    group by o.id order by 3 desc, o.name limit 1500`;
}

type Count<K> = { k: K; n: number };
type PlaceRow = { c: string | null; l: string | null; n: number };
type FacetSnapshot = {
  places: PlaceRow[];
  categories: Count<string>[];
  grades: Count<string>[];
  languages: Count<string>[];
  experience: Count<number>[];
  org_types: Count<string>[];
  job_types: Count<string>[];
  stats: { active: number; orgs: number; countries: number; remote: number; this_week: number };
};

/** Snapshot queries still running, so callers at the same moment share one. */
const snapshotsInFlight = new Map<boolean, Promise<FacetSnapshot>>();

/**
 * Every count the filters and the homepage show, in ONE query over the open
 * listings. The facet functions below all read it, and calls made while it is
 * running share it: a page that asks for eight kinds of counts at once (the
 * homepage, the job lists) runs one query instead of eight (see the pool-size
 * note in src/lib/db.ts). Nothing is kept once the query has finished.
 */
function facetSnapshot(includeDemo: boolean): Promise<FacetSnapshot> {
  let p = snapshotsInFlight.get(includeDemo);
  if (!p) {
    p = queryFacetSnapshot(includeDemo).finally(() => snapshotsInFlight.delete(includeDemo));
    snapshotsInFlight.set(includeDemo, p);
  }
  return p;
}

async function queryFacetSnapshot(includeDemo: boolean): Promise<FacetSnapshot> {
  // In a transaction for its statement time limit (see transaction() in src/lib/db.ts).
  const [r] = await transaction(async (tx) => await tx<FacetSnapshot[]>`
    with open as materialized (
      select j.country_code, j.location_text, j.category, ${gradeKey()} as grade, j.languages, j.min_experience_years, j.job_type, j.is_remote,
             j.organization_id, coalesce(j.published_at, j.first_seen_at) as posted, o.org_type
      from jobs j left join organizations o on o.id = j.organization_id
      where ${isListed()} and (${includeDemo} or not j.is_demo)
    )
    select
      (select coalesce(json_agg(json_build_object('c', c, 'l', l, 'n', n)), '[]'::json)
         from (select country_code as c, location_text as l, count(*)::int as n from open group by 1, 2) x) as places,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n)), '[]'::json)
         from (select category as k, count(*)::int as n from open group by 1) x) as categories,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by k), '[]'::json)
         from (select grade as k, count(*)::int as n from open where grade is not null group by 1) x) as grades,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by n desc, k), '[]'::json)
         from (select l as k, count(*)::int as n from open, unnest(open.languages) l group by 1) x) as languages,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n)), '[]'::json)
         from (select min_experience_years as k, count(*)::int as n from open where min_experience_years is not null group by 1) x) as experience,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n)), '[]'::json)
         from (select org_type as k, count(*)::int as n from open where org_type is not null group by 1) x) as org_types,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by n desc, k), '[]'::json)
         from (select job_type as k, count(*)::int as n from open where job_type is not null group by 1) x) as job_types,
      (select json_build_object(
                'active', count(*)::int,
                'orgs', count(distinct organization_id)::int,
                'countries', count(distinct country_code)::int,
                'remote', (count(*) filter (where is_remote or lower(coalesce(location_text, '')) ~ ${REMOTE_PLACE_SQL}))::int,
                'this_week', (count(*) filter (where posted >= now() - interval '7 days'))::int)
         from open) as stats`);
  return r;
}

/**
 * Country and region counts from (country, location text, count) rows. A listing counts under its
 * own country and every country its location text names, the same rule the filter uses
 * (placeCondition), so a listing for two countries is counted under both. A region counts each
 * listing once.
 */
function placeCounts(rows: PlaceRow[]) {
  const countries = new Map<string, number>();
  const regions = new Map<string, number>();
  for (const r of rows) {
    const codes = new Set(countriesInLocation(r.l));
    if (r.c) codes.add(r.c);
    for (const c of codes) countries.set(c, (countries.get(c) ?? 0) + r.n);
    for (const reg of REGIONS) if (reg.codes.some((c) => codes.has(c))) regions.set(reg.slug, (regions.get(reg.slug) ?? 0) + r.n);
  }
  return {
    countries: [...countries]
      .map(([code, count]) => ({ country: countryByCode(code), code, count }))
      .filter((r) => r.country)
      .map((r) => ({ code: r.code, slug: r.country!.slug, name: r.country!.name, count: r.count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    // Most vacancies first, like the countries (ties A to Z).
    regions: REGIONS.map((r) => ({ slug: r.slug, name: r.name, count: regions.get(r.slug) ?? 0 })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

export async function countryFacets(includeDemo = true) {
  return placeCounts((await facetSnapshot(includeDemo)).places).countries;
}

export async function categoryFacets(includeDemo = true) {
  const { categories } = await facetSnapshot(includeDemo);
  const counts = new Map(categories.map((r) => [r.k, r.n]));
  return ALL_CATEGORIES.map((c) => ({ ...c, count: counts.get(c.slug) ?? 0 }));
}

/** Region counts (the same snapshot, no extra query). */
export async function regionFacets(includeDemo = true) {
  return placeCounts((await facetSnapshot(includeDemo)).places).regions;
}

export async function gradeFacets() {
  return (await facetSnapshot(true)).grades.map((r) => ({ grade: r.k, count: r.n }));
}

export async function languageFacets() {
  return (await facetSnapshot(true)).languages.map((r) => ({ lang: r.k, count: r.n }));
}

export async function experienceFacets() {
  const rows = (await facetSnapshot(true)).experience;
  return EXPERIENCE_BANDS.map((b) => ({ ...b, count: rows.filter((r) => r.k >= b.min && r.k <= b.max).reduce((n, r) => n + r.n, 0) }));
}

export async function orgTypeFacets() {
  const rows = (await facetSnapshot(true)).org_types;
  return ORG_TYPES.map((t) => ({ ...t, count: rows.find((r) => r.k === t.type)?.n ?? 0 }));
}

export async function jobTypeFacets() {
  return (await facetSnapshot(true)).job_types.map((r) => ({ job_type: r.k, count: r.n }));
}

/**
 * Open listings by employer type (ORG_TYPES type names → count), for the header and footer menus,
 * which leave out a type with none. One small query, shared by everything in one render (cache).
 */
export const employerTypeCounts = cache(async (): Promise<Map<string, number>> => {
  const rows = await sql<{ k: string; n: number }[]>`
    select o.org_type as k, count(*)::int as n from jobs j join organizations o on o.id = j.organization_id
    where ${isListed()} and o.org_type is not null group by 1`;
  return new Map(rows.map((r) => [r.k, r.n]));
});

/**
 * For Admin → Overview: the vacancies the site lists (the number visitors see, as siteStats) and why other
 * active rows aren't listed: held until their missing details are looked for, past their closing date
 * (marked closed at the next import), or an older copy of a vacancy posted twice.
 */
export async function vacancyBreakdown(): Promise<{ active: number; listed: number; held: number; pastDeadline: number; duplicates: number }> {
  const [r] = await sql<{ active: number; listed: number; held: number; past_deadline: number }[]>`
    select count(*) filter (where j.status = 'active')::int as active,
           count(*) filter (where ${isListed()})::int as listed,
           count(*) filter (where j.status = 'active' and j.held)::int as held,
           count(*) filter (where j.status = 'active' and not j.held and j.deadline < (now() at time zone ${OPEN_DAY_ZONE})::date)::int as past_deadline
    from jobs j where j.status = 'active'`;
  return { active: r.active, listed: r.listed, held: r.held, pastDeadline: r.past_deadline, duplicates: Math.max(0, r.active - r.listed - r.held - r.past_deadline) };
}

export async function siteStats() {
  return (await facetSnapshot(true)).stats;
}

// ── Facets for the current filters ───────────────────────────

export type FilteredFacets = {
  orgs: { slug: string; name: string; count: number }[];
  countries: { code: string; slug: string; name: string; count: number }[];
  regions: { slug: string; name: string; count: number }[];
  categories: { slug: string; name: string; count: number }[];
  grades: { grade: string; count: number }[];
  types: { job_type: string; count: number }[];
  langs: { lang: string; count: number }[];
  exps: { value: string; name: string; count: number }[];
  edus: { value: string; name: string; count: number }[];
  orgTypes: { value: string; name: string; count: number }[];
  /** For each filter that is set: how many listings match once that one filter is removed. */
  without: Partial<Record<FilterKey, number>>;
};

/**
 * Option counts for the filter form that reflect the other filters in use: the count beside
 * "Kenya" is what you get by choosing Kenya while keeping everything else. Each facet leaves
 * out its own filter, so you can switch between its options. One query over the open listings.
 * `mode` is the match mode the results used (see searchJobs).
 */
/**
 * Every organization, country, language, grade and contract type any listing has ever had (open
 * or not), so a filter keeps offering a choice after its last vacancy closes (shown with 0).
 * Read at most once an hour.
 */
type EverSeen = { orgs: { slug: string; name: string }[]; countries: string[]; languages: string[]; grades: string[]; types: string[] };
let everSeenCache: { at: number; value: EverSeen } | null = null;
async function everSeen(): Promise<EverSeen> {
  if (everSeenCache && Date.now() - everSeenCache.at < 3_600_000) return everSeenCache.value;
  const [r] = await transaction(async (tx) => await tx<EverSeen[]>`
    select
      (select coalesce(json_agg(json_build_object('slug', o.slug, 'name', o.name) order by o.name), '[]'::json)
         from organizations o where exists (select 1 from jobs j where j.organization_id = o.id and not j.is_demo)) as orgs,
      (select coalesce(array_agg(distinct country_code), '{}') from jobs where country_code is not null and not is_demo) as countries,
      (select coalesce(array_agg(distinct l), '{}') from jobs, unnest(languages) l where not is_demo) as languages,
      (select coalesce(array_agg(distinct grade), '{}') from jobs where grade is not null and not is_demo) as grades,
      (select coalesce(array_agg(distinct job_type), '{}') from jobs where job_type is not null and not is_demo) as types`);
  everSeenCache = { at: Date.now(), value: r };
  return r;
}

/** Adds the choices that once had vacancies but have none for this search, with a count of 0, after the others. */
function withEverSeen(f: FilteredFacets, e: EverSeen): FilteredFacets {
  const has = <T,>(list: T[], key: (x: T) => string) => new Set(list.map(key));
  const orgSet = has(f.orgs, (o) => o.slug);
  const countrySet = has(f.countries, (c) => c.code);
  const langSet = has(f.langs, (l) => l.lang);
  const gradeSet = has(f.grades, (g) => g.grade);
  const typeSet = has(f.types, (t) => t.job_type);
  return {
    ...f,
    orgs: [...f.orgs, ...e.orgs.filter((o) => !orgSet.has(o.slug)).map((o) => ({ ...o, count: 0 }))],
    countries: [...f.countries, ...e.countries.filter((c) => !countrySet.has(c)).flatMap((code) => {
      const c = countryByCode(code);
      return c ? [{ code, slug: c.slug, name: c.name, count: 0 }] : [];
    }).sort((a, b) => a.name.localeCompare(b.name))],
    langs: [...f.langs, ...e.languages.filter((l) => !langSet.has(l)).sort().map((lang) => ({ lang, count: 0 }))],
    grades: [...f.grades, ...e.grades.filter((g) => !gradeSet.has(g)).map((grade) => ({ grade, count: 0 }))],
    types: [...f.types, ...e.types.filter((t) => !typeSet.has(t)).map((job_type) => ({ job_type, count: 0 }))],
  };
}

export async function filteredFacets(input: JobFilters, mode: MatchMode = "all"): Promise<FilteredFacets> {
  const [f, e] = await Promise.all([filteredFacetsNow(input, mode), everSeen().catch(() => null)]);
  return e ? withEverSeen(f, e) : f;
}

async function filteredFacetsNow(input: JobFilters, mode: MatchMode = "all"): Promise<FilteredFacets> {
  const f = withSearchIntent(input);
  const conds = filterConditions(f, mode);
  const active = FILTER_KEYS.filter((k) => conds[k]);
  const flag = (k: FilterKey) => conds[k] ?? sql`true`;
  // Static column names for each filter's yes/no flag.
  const col: Record<FilterKey, Frag> = {
    q: sql`c_q`, org: sql`c_org`, where: sql`c_where`, grade: sql`c_grade`, orgtype: sql`c_orgtype`, lang: sql`c_lang`, exp: sql`c_exp`,
    category: sql`c_category`, remote: sql`c_remote`, type: sql`c_type`, posted: sql`c_posted`, closing: sql`c_closing`, hidelocal: sql`c_hidelocal`, hideintern: sql`c_hideintern`, hideconsult: sql`c_hideconsult`, hidevol: sql`c_hidevol`, hidesecond: sql`c_hidesecond`,
    edu: sql`c_edu`, xorg: sql`c_xorg`, xwhere: sql`c_xwhere`, intitle: sql`c_intitle`,
  };
  const except = (skip?: FilterKey) => active.filter((k) => k !== skip).reduce<Frag>((a, k) => sql`${a} and ${col[k]}`, sql`true`);
  const without = active.length
    ? active.map((k) => sql`${k}::text, (count(*) filter (where ${except(k)}))::int`).reduce((a, b) => sql`${a}, ${b}`)
    : null;
  // In a transaction for its statement time limit (see transaction() in src/lib/db.ts), like facetSnapshot.
  const [r] = await transaction(async (tx) => await tx<{
    orgs: { k: string; nm: string; n: number }[]; places: PlaceRow[]; categories: Count<string>[]; grades: Count<string>[];
    languages: Count<string>[]; experience: Count<number>[]; education: Count<string>[]; org_types: Count<string>[]; job_types: Count<string>[];
    without: Partial<Record<FilterKey, number>> | null;
  }[]>`
    with base as materialized (
      select j.country_code, j.location_text, j.category, ${gradeKey()} as grade, j.languages, j.min_experience_years, j.job_type, j.min_education,
             o.slug as org_slug, o.name as org_name, o.org_type,
             (${flag("q")}) as c_q, (${flag("org")}) as c_org, (${flag("where")}) as c_where, (${flag("grade")}) as c_grade,
             (${flag("orgtype")}) as c_orgtype, (${flag("lang")}) as c_lang, (${flag("exp")}) as c_exp, (${flag("category")}) as c_category,
             (${flag("remote")}) as c_remote, (${flag("type")}) as c_type, (${flag("posted")}) as c_posted, (${flag("closing")}) as c_closing,
             (${flag("hidelocal")}) as c_hidelocal, (${flag("hideintern")}) as c_hideintern, (${flag("hideconsult")}) as c_hideconsult, (${flag("hidevol")}) as c_hidevol, (${flag("hidesecond")}) as c_hidesecond, (${flag("edu")}) as c_edu, (${flag("xorg")}) as c_xorg, (${flag("xwhere")}) as c_xwhere,
             (${flag("intitle")}) as c_intitle
      from jobs j left join organizations o on o.id = j.organization_id
      where ${baseCondition(f)}
    )
    select
      (select coalesce(json_agg(json_build_object('k', k, 'nm', nm, 'n', n) order by n desc, nm), '[]'::json)
         from (select org_slug as k, min(org_name) as nm, count(*)::int as n from base where org_slug is not null and ${except("org")} group by 1) x) as orgs,
      (select coalesce(json_agg(json_build_object('c', c, 'l', l, 'n', n)), '[]'::json)
         from (select country_code as c, location_text as l, count(*)::int as n from base where ${except("where")} group by 1, 2) x) as places,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n)), '[]'::json)
         from (select category as k, count(*)::int as n from base where ${except("category")} group by 1) x) as categories,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by k), '[]'::json)
         from (select grade as k, count(*)::int as n from base where grade is not null and ${except("grade")} group by 1) x) as grades,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by n desc, k), '[]'::json)
         from (select l as k, count(*)::int as n from base, unnest(base.languages) l where ${except("lang")} group by 1) x) as languages,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n)), '[]'::json)
         from (select min_experience_years as k, count(*)::int as n from base where min_experience_years is not null and ${except("exp")} group by 1) x) as experience,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n)), '[]'::json)
         from (select min_education as k, count(*)::int as n from base where min_education is not null and ${except("edu")} group by 1) x) as education,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n)), '[]'::json)
         from (select org_type as k, count(*)::int as n from base where org_type is not null and ${except("orgtype")} group by 1) x) as org_types,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by n desc, k), '[]'::json)
         from (select job_type as k, count(*)::int as n from base where job_type is not null and ${except("type")} group by 1) x) as job_types,
      ${without ? sql`(select json_build_object(${without}) from base)` : sql`null::json`} as without`);
  const places = placeCounts(r.places);
  const cats = new Map(r.categories.map((x) => [x.k, x.n]));
  return {
    orgs: r.orgs.map((o) => ({ slug: o.k, name: o.nm, count: o.n })),
    countries: places.countries,
    regions: places.regions,
    categories: ALL_CATEGORIES.map((c) => ({ slug: c.slug, name: c.name, count: cats.get(c.slug) ?? 0 })),
    grades: r.grades.map((g) => ({ grade: g.k, count: g.n })),
    types: r.job_types.map((t) => ({ job_type: t.k, count: t.n })),
    langs: r.languages.map((l) => ({ lang: l.k, count: l.n })),
    exps: EXPERIENCE_BANDS.map((b) => ({ value: b.value, name: b.name, count: r.experience.filter((e) => e.k >= b.min && e.k <= b.max).reduce((n, e) => n + e.n, 0) })),
    edus: EDUCATION_OPTIONS.map((o) => ({ value: o.value, name: o.name, count: r.education.find((e) => e.k === o.level)?.n ?? 0 })),
    orgTypes: ORG_TYPES.map((t) => ({ value: t.value, name: t.name, count: r.org_types.find((x) => x.k === t.type)?.n ?? 0 })),
    without: r.without ?? {},
  };
}

export async function getOrganization(slug: string) {
  // Slugs are lower-case letters, digits and hyphens; anything else (e.g. a NUL byte from the URL) is no organization.
  if (typeof slug !== "string" || !/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const rows = await sql<{ id: number; slug: string; name: string; short_name: string | null; org_type: string | null; logo: string | null }[]>`
    select id, slug, name, short_name, org_type, case when logo is not null and not ${logoProtectedSql("organizations")} then slug end as logo from organizations where slug = ${slug}`;
  return rows[0] ?? null;
}

/**
 * The filters without values no listing can have: organizations that don't exist (org, xorg) and
 * grades no listing has ever had ("grade=XYZ1"; the grade groups and the UN grades are always kept).
 * Other filters are checked against fixed lists in parseFilters already. The same object when
 * nothing was dropped, so the page can tell (it then sends the browser to the address without them).
 */
export async function validFilters(f: JobFilters): Promise<JobFilters> {
  const slugsUsed = [...new Set([...(f.org ?? []), ...(f.xorg ?? [])])];
  const odd = (f.grade ?? []).filter((g) => !GRADE_GROUPS.some((x) => x.value === g || x.grades.includes(g)) && !UN_GRADE_RE.test(g));
  if (!slugsUsed.length && !odd.length) return f;
  const [known, grades] = await Promise.all([
    slugsUsed.length ? sql<{ slug: string }[]>`select slug from organizations where slug = any(${slugsUsed})`.then((r) => new Set(r.map((o) => o.slug))) : Promise.resolve(new Set<string>()),
    odd.length
      ? transaction(async (tx) => await tx<{ g: string }[]>`select distinct upper(grade) as g from jobs where upper(grade) = any(${odd})`).then((r) => new Set(r.map((x) => x.g)))
      : Promise.resolve(new Set<string>()),
  ]);
  const org = f.org?.filter((s) => known.has(s));
  const xorg = f.xorg?.filter((s) => known.has(s));
  const grade = f.grade?.filter((g) => !odd.includes(g) || grades.has(g));
  if (org?.length === f.org?.length && xorg?.length === f.xorg?.length && grade?.length === f.grade?.length) return f;
  const out: JobFilters = { ...f, org: org?.length ? org : undefined, xorg: xorg?.length ? xorg : undefined, grade: grade?.length ? grade : undefined };
  if (!out.unstated || !derivedFilters(out).length) delete out.unstated;
  return out;
}

/** Several organizations by slug (the organization filter's chips and labels), in the order given; unknown slugs are left out. */
export async function getOrganizations(slugs: string[]): Promise<{ slug: string; name: string; short_name: string | null }[]> {
  const list = slugs.filter((s) => typeof s === "string" && /^[a-z0-9-]{1,80}$/.test(s)).slice(0, 20);
  if (!list.length) return [];
  const rows = await sql<{ slug: string; name: string; short_name: string | null }[]>`select slug, name, short_name from organizations where slug = any(${list})`;
  return list.flatMap((s) => rows.find((r) => r.slug === s) ?? []);
}

/** How far back "recent" listings go for an organization's posting mix (organizationPostingMix). */
export const POSTING_MIX_DAYS = 180;

/**
 * What an organization's listings usually are, for its page: contract types and grade groups
 * (gradeKey, so IOM's "(P)" counts as Professional) among its open listings and those first seen
 * in the past POSTING_MIX_DAYS days, closed ones included, each with how many state it. Demo
 * listings count only on a site that shows them.
 */
export async function organizationPostingMix(slug: string): Promise<{ total: number; types: Count<string>[]; grades: Count<string>[] }> {
  const [r] = await transaction(async (tx) => await tx<{ total: number; types: Count<string>[]; grades: Count<string>[] }[]>`
    with mine as materialized (
      select j.job_type, ${gradeKey()} as grade
      from jobs j join organizations o on o.id = j.organization_id
      where o.slug = ${slug} and (${isOpen()} or j.first_seen_at >= now() - make_interval(days => ${POSTING_MIX_DAYS}))
    )
    select
      (select count(*)::int from mine) as total,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by n desc, k), '[]'::json)
         from (select job_type as k, count(*)::int as n from mine where job_type is not null group by 1) x) as types,
      (select coalesce(json_agg(json_build_object('k', k, 'n', n) order by n desc, k), '[]'::json)
         from (select grade as k, count(*)::int as n from mine where grade is not null group by 1) x) as grades`);
  return r;
}

export async function hasDemoJobs(): Promise<boolean> {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from jobs j where j.is_demo and ${isOpen()}`;
  return r.n > 0;
}

/**
 * How often a vacancy closes within a week of being posted (listings first seen in the last 90 days
 * with a closing date), as "About 1 in 5", for the daily-alerts pitch. Null when too few listings
 * or too rare to be worth saying. Kept for 6 hours per server.
 */
let closingWeekMemo: { at: number; value: string | null } | null = null;
export async function closingWithinWeekShare(): Promise<string | null> {
  if (closingWeekMemo && Date.now() - closingWeekMemo.at < 6 * 3600_000) return closingWeekMemo.value;
  let value: string | null = null;
  try {
    const [r] = await sql<{ n: number; week: number }[]>`
      select count(*)::int as n,
             count(*) filter (where deadline - coalesce(published_at, first_seen_at)::date <= 7)::int as week
        from jobs
       where not is_demo and deadline is not null and first_seen_at > now() - interval '90 days'
         and deadline >= coalesce(published_at, first_seen_at)::date`;
    value = shareWords(r?.n ?? 0, r?.week ?? 0);
  } catch {
    value = null;
  }
  closingWeekMemo = { at: Date.now(), value };
  return value;
}

/** "About 1 in 5" from counts; null below 100 listings or under 1 in 10. */
export function shareWords(n: number, part: number): string | null {
  if (n < 100 || part / n < 0.1) return null;
  if (part / n >= 0.45) return "About half of";
  return `About 1 in ${Math.round(n / part)}`;
}
