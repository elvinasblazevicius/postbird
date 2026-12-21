/**
 * Turns one raw feed item into a structured job. Every field is taken
 * from the item itself (title, labelled lines in the text, feed tags,
 * link domain). When a value isn't clearly present it stays null and
 * the site shows "Not specified".
 */
import { isBareFrontPage } from "@/lib/apply-link";
import { CATEGORIES, OTHER_CATEGORY } from "@/config/categories";
import { COUNTRIES, countryByCode } from "@/config/countries";
import { DUTY_STATIONS } from "@/config/cities";
import { KNOWN_ORGS, type KnownOrg } from "@/config/organizations";
import { LANGUAGE_ALIASES, LANGUAGES } from "@/config/regions";
import { IMPORT_SETTINGS } from "@/config/import";
import { stripBoardSummary, stripBoardText } from "@/lib/board-text";
import { escapeRegExp, excerpt, htmlToText, normalizeForCompare, oneLine, sanitizeDescriptionMax, slugify } from "@/lib/text";
import { extractDeadline, findDate, parseFeedDate } from "./dates";
import type { RawItem } from "./parse";
import { isJunkTitle, cleanTitle, stripOrgFromTitle, titleForSlug } from "./title";
import { canonicalizeUrl, hostOf, isListingSite, pickApplyUrl, sha256 } from "./url";
import { allLinks, endsWithHost, findEmployerLink, findOrgWebsite, PROCUREMENT_HOSTS } from "./employer-link";

export type ContentPolicy = "none" | "excerpt" | "full";

export type FeedContext = {
  id: number;
  name: string;
  defaultOrganization: string | null;
  contentPolicy: ContentPolicy;
};

export type OrgRef = { name: string; slug: string; short: string | null; type: string | null; website: string | null };

export type NormalizedJob = {
  title: string;
  slug: string;
  organization: OrgRef | null;
  countryCode: string | null;
  city: string | null;
  locationText: string | null;
  isRemote: boolean | null;
  category: string;
  jobType: string | null;
  grade: string | null;
  /** Languages (besides English) the posting requires. */
  languages: string[] | null;
  /** Languages (besides English) the posting calls an advantage or desirable. */
  desirableLanguages: string[] | null;
  minExperienceYears: number | null;
  reference: string | null;
  summary: string | null;
  descriptionHtml: string | null;
  contentPolicy: ContentPolicy;
  /** Where to apply: always the employer's own link (never a job board). */
  applyUrl: string;
  applyHost: string;
  /** Host of the feed item's own link (used to tell sites apart when merging duplicates). */
  sourceHost: string;
  /** Identifies the feed item: hash of its own canonical link. */
  urlHash: string;
  fingerprint: string | null;
  publishedAt: Date | null;
  deadline: string | null;
  guid: string | null;
  sourceTitle: string | null;
};

export class ItemSkipped extends Error {}

// ── Lookup tables ────────────────────────────────────────────

type Matcher = { re: RegExp; value: string; len: number };

function phraseRegex(phrase: string): RegExp {
  const prefix = phrase.endsWith("*");
  const core = escapeRegExp(normalizeForCompare(prefix ? phrase.slice(0, -1) : phrase));
  return new RegExp(`(?:^|\\s)${core}${prefix ? "" : "(?=\\s|$)"}`);
}

const COUNTRY_NAMES = new Map<string, string>(
  COUNTRIES.flatMap((c) => [c.name, ...c.aliases].map((n) => [normalizeForCompare(n), c.code] as [string, string])),
);

const COUNTRY_MATCHERS: Matcher[] = COUNTRIES.flatMap((c) =>
  [c.name, ...c.aliases].map((n) => ({ re: phraseRegex(n), value: c.code, len: n.length })),
).sort((a, b) => b.len - a.len);

const CITY_MATCHERS: Matcher[] = Object.keys(DUTY_STATIONS)
  .map((city) => ({ re: phraseRegex(city), value: city, len: city.length }))
  .sort((a, b) => b.len - a.len);

const ORG_INDEX = new Map<string, KnownOrg>();
for (const o of KNOWN_ORGS) {
  for (const n of [o.name, o.short, ...(o.aliases ?? [])]) if (n) ORG_INDEX.set(normalizeForCompare(n), o);
}

const CATEGORY_MATCHERS = CATEGORIES.map((c) => ({ slug: c.slug, res: c.keywords.map(phraseRegex) }));

// ── Helpers ──────────────────────────────────────────────────

/** Countries mentioned in a short text, longest names first, without overlaps. */
export function findCountries(text: string): string[] {
  let s = ` ${normalizeForCompare(text)} `;
  const found: string[] = [];
  for (const m of COUNTRY_MATCHERS) {
    const hit = s.match(m.re);
    if (hit && hit.index !== undefined) {
      if (!found.includes(m.value)) found.push(m.value);
      s = s.slice(0, hit.index) + " ".repeat(hit[0].length) + s.slice(hit.index + hit[0].length);
    }
  }
  return found;
}

export function findCity(text: string): string | null {
  const s = ` ${normalizeForCompare(text)} `;
  for (const m of CITY_MATCHERS) if (m.re.test(s)) return m.value;
  return null;
}

/** Names and other spellings of two or more words, longest first, for titles that start with one. */
const MULTIWORD_NAMES: [string, KnownOrg][] = KNOWN_ORGS
  .flatMap((o) => [o.name, o.short, ...(o.aliases ?? [])].filter((n): n is string => !!n && /\s/.test(n.trim()) && n.trim().length >= 8).map((n) => [n.trim(), o] as [string, KnownOrg]))
  .sort((a, b) => b[0].length - a[0].length);

export function knownOrgByName(name: string | null | undefined): KnownOrg | undefined {
  if (!name) return undefined;
  const direct = ORG_INDEX.get(normalizeForCompare(name));
  if (direct) return direct;
  // Job boards often shorten "United Nations" to "UN" and write "Program" for "Programme".
  const variant = name.replace(/^\s*UN\s+/, "United Nations ").replace(/\bProgram\b/g, "Programme");
  return variant !== name ? ORG_INDEX.get(normalizeForCompare(variant)) : undefined;
}

export function knownOrgByHost(host: string): KnownOrg | undefined {
  if (!host) return undefined;
  return KNOWN_ORGS.find((o) => o.domains?.some((d) => host === d || host.endsWith(`.${d}`)));
}

/** Words too common to tell an organization by on their own ("international", "world"). */
const COMMON_FIRST_WORDS = new Set(["international", "world", "global", "united", "european", "save", "the", "action", "danish", "norwegian", "swiss", "asian", "african", "pacific", "catholic", "plan", "care"]);

/** An organization from its account name on a recruitment service ("streetchildcareers" → Street Child, "heifer" → Heifer International). */
function knownOrgByAccount(account: string): KnownOrg | undefined {
  const direct = knownOrgByName(account);
  if (direct) return direct;
  const a = account.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(careers?|jobs|recruitment|hr)$/, "");
  if (a.length < 5) return undefined;
  return KNOWN_ORGS.find((o) => {
    const words = normalizeForCompare(o.name).split(" ").filter(Boolean);
    return words.join("") === a || (words.length > 1 && words[0] === a && !COMMON_FIRST_WORDS.has(a));
  });
}

/**
 * The employer from its account on a recruitment service, where the address names it:
 * jobs.smartrecruiters.com/{account}/…, apply.workable.com/{account}/…, jobs.jobvite.com/{account}/….
 */
/**
 * The Oracle recruiting site that UNDP shares with UN Women and UNFPA names each one's site in the address
 * (…/CandidateExperience/en/sites/CX_1001/job/38543). CX_1's "/requisitions/" addresses also carry other
 * employers' posts, so only its "/job/" ones are UNDP's.
 */
const UNDP_ORACLE_SITES: Record<string, string> = { CX_1001: "UN Women", CX_2003: "UNFPA" };

export function knownOrgByAtsPath(url: string): KnownOrg | undefined {
  try {
    const u = new URL(url);
    // The International Criminal Court's SuccessFactors account (its own pages name it; seen Dec 2026).
    if (/^career\d*\.successfactors\.eu$/i.test(u.hostname) && u.searchParams.get("company") === "1657261P") return knownOrgByName("International Criminal Court");
    if (/^estm\.fa\.em2\.oraclecloud\.com$/i.test(u.hostname)) {
      const site = u.pathname.match(/\/sites\/(CX_\d+)\/(requisitions\/)?job\//);
      if (!site) return undefined;
      const name = UNDP_ORACLE_SITES[site[1]] ?? (site[1] === "CX_1" && !site[2] ? "UNDP" : undefined);
      return name ? knownOrgByName(name) : undefined;
    }
    // Workday's shared address names the employer's account after /recruiting/ (wd3.myworkdaysite.com/recruiting/wfp/…).
    if (/(^|\.)myworkdaysite\.com$/i.test(u.hostname)) {
      const tenant = u.pathname.match(/^\/(?:[a-z]{2}-[A-Z]{2}\/)?recruiting\/([^/]+)/)?.[1];
      return tenant ? knownOrgByAccount(decodeURIComponent(tenant)) : undefined;
    }
    // Workday's own address names the account first: unhcr.wd3.myworkdayjobs.com, imf.wd5…, theirc.wd1….
    const tenant = u.hostname.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i)?.[1];
    if (tenant) return knownOrgByAccount(tenant) ?? (/^the[a-z]{3,}$/i.test(tenant) ? knownOrgByName(tenant.slice(3)) : undefined);
    if (!/(^|\.)(smartrecruiters\.com|workable\.com|jobvite\.com)$/i.test(u.hostname)) return undefined;
    const account = decodeURIComponent(u.pathname.split("/")[1] ?? "");
    return account ? knownOrgByAccount(account) : undefined;
  } catch {
    return undefined;
  }
}

/** Words that make a Workday place part an office or area rather than a town. */
const NOT_A_TOWN = /\d|remote|cluster|region|national|nacional|country|multiple|office|oficina|bureau|zone|field|various|home|hub|headquarters|\bhq\b/i;

/**
 * The place Workday writes in a job's address (…/job/Bukavu-Democratic-Republic-of-the-Congo/Title_JR123,
 * …/job/USA-Washington-DC/…, …/job/Denver-CO-USA/…), for listings whose feed gives none.
 * Only when it names exactly one country. Pure, so it is unit-tested.
 */
export function placeFromWorkdayUrl(url: string): { countryCode: string; city: string | null; locationText: string } | null {
  const seg = url.match(/myworkday(?:jobs|site)\.com\/.*?\/job\/([^/?#]+)\/[^/?#]+/i)?.[1];
  if (!seg) return null;
  let raw: string;
  try { raw = decodeURIComponent(seg); } catch { return null; }
  const words = raw.replace(/[-_+]+/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const all = findCountries(words.join(" "));
  if (all.length !== 1) return null;
  const code = all[0];
  const country = countryByCode(code)?.name ?? code;
  // The country is at one end, written in full ("Democratic Republic of the Congo", "USA"; Workday's
  // "Egypt Republic of" without its tail): what is left is the place within it.
  const ws = words.length > 2 && /^republic$/i.test(words[words.length - 2]) && /^of$/i.test(words[words.length - 1]) ? words.slice(0, -2) : words;
  const isCountry = (part: string[]) => part.length > 0 && COUNTRY_NAMES.get(normalizeForCompare(part.join(" "))) === code;
  let rest: string[] | null = null;
  for (let n = ws.length; n >= 1 && !rest; n--) {
    if (isCountry(ws.slice(ws.length - n))) rest = ws.slice(0, ws.length - n);
    else if (isCountry(ws.slice(0, n))) rest = ws.slice(n);
  }
  if (!rest) return null;
  // "Denver CO": a US state or province code after the town.
  const state = rest.length > 1 && /^[A-Z]{2}$/.test(rest[rest.length - 1]) ? rest.pop()! : null;
  const place = rest.join(" ").trim();
  const city = state === "DC" && /^washington$/i.test(place) ? "Washington DC" : place && place.length <= 30 && !NOT_A_TOWN.test(place) && !findCountries(place).length ? place : null;
  return { countryCode: code, city, locationText: [place, state, country].filter(Boolean).join(", ") };
}

export function toOrgRef(name: string): OrgRef {
  const known =
    knownOrgByName(name) ??
    name.split(/\s[-–—|]\s|\(|\)|,/).map((p) => knownOrgByName(p)).find(Boolean);
  if (known) return { name: known.name, slug: slugify(known.short && known.short.length <= 12 ? known.short : known.name, 60), short: known.short ?? null, type: known.type, website: known.domains?.[0] ?? null };
  const clean = oneLine(name).slice(0, 120);
  return { name: clean, slug: slugify(clean, 60), short: null, type: null, website: null };
}

/**
 * An employer's internal unit written in its "Organization" field, not an organization:
 * "AF_COD Democratic Republic of Congo", "WP_VUT Vanuatu", "HQ/OSH Op Support, Sec Mgmt…"
 * (WHO), "BOL Bolivia" (PAHO country office). A known short name ("WFP Kenya") is kept.
 */
export function isUnitCode(name: string): boolean {
  const n = name.trim();
  if (/^[A-Z]{2,4}[_/][A-Z0-9]{2,6}\b/.test(n)) return true;
  const m = n.match(/^([A-Z]{3}) (.{3,40})$/);
  return !!m && !knownOrgByName(m[1]) && findCountries(m[2]).length === 1 && !ORGISH_WORD.test(m[2]);
}
const ORGISH_WORD = /\b(office|programme|program|mission|fund|agency)\b/i;

const ORGISH = /\b(organi[sz]ation|fund|programme|program|agency|bank|council|committee|office|institute|foundation|international|united nations|union|commission|association|society|federation|mission|cent(re|er)|secretariat|ngo|alliance|network|trust|unit|authority|court|tribunal|initiative|partnership|facility|corps|rescue|relief|aid|care|vision|children)\b/i;

/**
 * Read "Label: value" pairs from text lines. Values stop at a pipe,
 * semicolon, bullet or the next "Label:" on the same line.
 */
function labelled(text: string, labels: string[], maxLen = 120, allowSemicolon = false): string | null {
  const stop = allowSemicolon ? "\\n|•" : "\\n|•;";
  const re = new RegExp(`(?:^|[\\n|•;,.]|\\s{2,})\\s*(?:${labels.join("|")})\\s*(?:\\([^)]{0,30}\\))?\\s*[:：]\\s*([^${stop}]{1,${maxLen + 40}})`, "i");
  const m = text.match(re);
  if (!m) return null;
  let v = m[1];
  // cut at the next "Something:" label on the same line
  v = v.replace(/\s{2,}\S[^:]{0,30}:.*$/, "").replace(/\s+[A-Z][A-Za-z /]{2,30}:\s.*$/, "");
  v = v.trim().replace(/[.,;]+$/, "");
  return v && v.length <= maxLen ? v : null;
}

const LOCATION_LABELS = ["primary location", "duty stations?", "duty station\\(s\\)", "duty locations?", "place of work", "post location", "location\\(s\\)", "locations?", "job location", "work location", "place of assignment", "place of performance", "lieu d['’]affectation", "lugar de destino", "country of assignment"];
const COUNTRY_LABELS = ["duty station country", "countr(?:y|ies)", "pays", "pa[ií]s"];
const CITY_LABELS = ["duty station city", "city", "ville", "ciudad"];
const ORG_LABELS = ["organi[sz]ation", "hiring organi[sz]ation", "agency", "employer", "entity", "organisme", "organismo"];
const GRADE_LABELS = ["grade", "grade level", "level", "post level", "category and level"];
const TYPE_LABELS = ["contract type", "type of contract", "contract", "appointment type", "type of appointment", "employment type", "vacancy type", "job type", "position type", "contract modality"];
const REF_LABELS = ["job id", "job opening id", "job opening number", "vacancy (?:number|no\\.?|notice(?: number)?)", "requisition(?: id| number)?", "reference(?: number| no\\.?)?", "ref\\.?", "va(?: no\\.?| number)", "post number", "position number"];

/**
 * EU staff grades: AD 5 to AD 16 (administrators), AST 1 to AST 11 (assistants), AST/SC 1 to
 * AST/SC 6 (secretaries and clerks), and contract agents' function groups FG I to FG IV.
 */
const EU_GRADE_SOURCE = "AST ?[/-] ?SC ?-? ?[1-6]|AST ?-? ?(?:1[01]|[1-9])|AD ?-? ?(?:1[0-6]|[5-9])|FG ?-? ?(?:IV|I{1,3})";
/**
 * Grades: UN common system (P, D, NO, G/GS, FS, ASG/USG), UN service contracts (SB, LICA, NPSA,
 * IPSA, ICS), EU staff (EU_GRADE_SOURCE) and the World Bank Group and IFC (GA to GK).
 */
const UN_EU_GRADE_SOURCE = `USG|ASG|${EU_GRADE_SOURCE}|D-?[12]|P-?[1-7]|NO-?[A-E]|NO ?[A-E]|G-?[1-7]|GS ?-?[1-7]|FS-?[1-7]|SB-?[1-5]|SC ?-?(?:1[01]|[1-9])|LICA ?-?\\d{1,2}|NPSA ?-?\\d{1,2}|IPSA ?-?\\d{1,2}|ICS ?-?\\d{1,2}`;
const GRADE_RE = new RegExp(`\\b(${UN_EU_GRADE_SOURCE}|G[A-K])\\b`);
/**
 * A title segment that is only a grade. World Bank Group grades are read from a "Grade:" line only:
 * in a title, "GA" is more often a place ("Atlanta, GA") than a grade.
 */
const TITLE_SEGMENT_GRADE_RE = new RegExp(`^(${UN_EU_GRADE_SOURCE})$`);
/** An EU grade anywhere in a title ("Contract Agent FG IV - Data Analyst"): the forms are distinctive enough. */
const EU_TITLE_GRADE_RE = new RegExp(`\\b(${EU_GRADE_SOURCE})\\b`);

/** A grade as stored: "P-3", "NO-B", "USG", "AD-6", "AST/SC-2", "FG-IV", "GG" (see gradeText in src/lib/grades.ts). */
export function normalizeGrade(g: string): string {
  let u = g.toUpperCase().replace(/\s+/g, " ").trim();
  // A "range" of one grade: "A6 - A6" is A6.
  const same = u.match(/^(\S+) ?[-–] ?(\S+)$/);
  if (same && same[1] === same[2]) u = same[1];
  const sc = u.match(/^AST ?[/-] ?SC ?-? ?([1-6])$/);
  if (sc) return `AST/SC-${sc[1]}`;
  const eu = u.match(/^(AD|AST|FG) ?-? ?(\d{1,2}|IV|I{1,3})$/);
  if (eu) return `${eu[1]}-${eu[2]}`;
  if (/^G[A-K]$/.test(u)) return u;
  const m = u.match(/^(USG|ASG|NO|GS|FS|SB|SC|LICA|NPSA|IPSA|ICS|D|P|G) ?[- ]? ?(\w+)$/);
  if (!m) return u;
  if (m[1] === "USG" || m[1] === "ASG") return m[1];
  // General Service is stored one way: "GS-4" and "G4" are both "G-4".
  return `${m[1] === "GS" ? "G" : m[1]}-${m[2]}`;
}

/** The grade from a "Grade:" line, a title segment that is only a grade ("(P-3)", "- AD 6"), or an EU grade anywhere in the title. */
export function detectGrade(title: string, gradeLabel: string | null): string | null {
  const titleGrade = [...title.matchAll(/\(([^)]{1,20})\)/g)].map((m) => m[1])
    .concat(title.split(/\s[-–—|]\s|,|\//))
    .map((x) => x.trim())
    .find((x) => TITLE_SEGMENT_GRADE_RE.test(x));
  const m = (gradeLabel && gradeLabel.match(GRADE_RE)) || (titleGrade ? titleGrade.match(TITLE_SEGMENT_GRADE_RE) : null) || title.match(EU_TITLE_GRADE_RE)
    // A grade written as the title's last word ("Administrative Assistant G6", "Programme Analyst NPSA 9", "Officer NOB"):
    // only the forms that can't be anything else (never "GA", a US state, nor a lone "P").
    || title.match(/\s((?:G|GS)-?[1-7]|NO-?[A-D]|NPSA ?-?\d{1,2}|LICA ?-?\d{1,2}|SC ?-?(?:1[01]|[1-9])|SB-?[1-5]|[PD]-[1-7])\s*$/);
  return m ? normalizeGrade(m[1]) : null;
}

export function detectJobType(text: string): string | null {
  const t = text.toLowerCase();
  if (/\btrainee(ship)?s?\b/.test(t)) return "Traineeship";
  if (/\binterns?(hip)?\b|\bstagiaire\b|\bpasant[ií]a\b/.test(t)) return "Internship";
  if (/\bfellow(ship)?s?\b/.test(t)) return "Fellowship";
  if (/\b(un )?volunteers?\b|\bunv\b/.test(t)) return "Volunteer";
  // EU staff categories: contract staff (CAST, function groups FG I to IV) and temporary staff.
  if (/\bcontract agents?\b/.test(t)) return "Contract agent";
  if (/\btemporary agents?\b/.test(t)) return "Temporary agent";
  if (/\bconsult(ant|ancy|ancies|ants)\b|\bindividual contractor\b|\bindividual consultant\b|\bfreelance\b/.test(t)) return "Consultancy";
  if (/\btemporary( appointment| job opening| position)?\b|\bshort[- ]term\b/.test(t)) return "Temporary";
  if (/\bfixed[- ]term\b|\bcontinuing appointment\b|\bpermanent\b|\bfta\b/.test(t)) return "Fixed-term";
  if (/\bpart[- ]time\b/.test(t)) return "Part-time";
  return null;
}

/** Titles naming gender work go to Gender even when they also name another field ("Gender Specialist, … Procurement Project"). */
const GENDER_FIRST = /\bgender\b/;

export function detectCategory(title: string): string {
  const s = ` ${normalizeForCompare(title)} `;
  if (GENDER_FIRST.test(s)) return "gender";
  for (const c of CATEGORY_MATCHERS) if (c.res.some((re) => re.test(s))) return c.slug;
  return OTHER_CATEGORY.slug;
}

/** Each language with every name it is written with (LANGUAGE_ALIASES: "Farsi" is Persian). */
/**
 * The same languages as French, Spanish and Portuguese vacancies name them, written without accents
 * (the requirement reader folds accents first: "français" → "francais", "árabe" → "arabe").
 */
const FOREIGN_LANGUAGE_NAMES: Record<string, string[]> = {
  French: ["francais", "frances", "frances", "frances"], Spanish: ["espagnol", "espanol", "espanhol"],
  Arabic: ["arabe"], Portuguese: ["portugais", "portugues"], Russian: ["russe", "ruso", "russo"],
  Chinese: ["chinois", "chino", "chines", "mandarin"], German: ["allemand", "aleman", "alemao"],
  Italian: ["italien", "italiano"], Dutch: ["neerlandais", "neerlandes", "holandes"], Swahili: ["swahili"],
};
const LANGUAGE_NAMES: readonly { lang: string; names: string[] }[] = LANGUAGES.map((lang) => ({
  lang,
  names: [...new Set([lang, ...Object.entries(LANGUAGE_ALIASES).filter(([, l]) => l === lang).map(([alias]) => alias), ...(FOREIGN_LANGUAGE_NAMES[lang] ?? [])])],
}));
const ALL_LANGUAGE_NAMES = LANGUAGE_NAMES.flatMap((l) => l.names);
/**
 * What may follow a language name when it names something else: a place ("French Polynesia",
 * "Czech Republic"), an organization or government ("Danish Refugee Council", "German Agency for
 * International Cooperation", "Swedish Embassy"), people ("Polish nationals"), or a place where a
 * language is spoken ("Spanish-speaking countries").
 */
const NOT_A_LANGUAGE_AFTER = "(?! Polynesia| Guiana| Southern| Republic| Refugee| Red Cross| Red Crescent| Church| Government| Ministry| Embassy| Agency| Council| Institute| International| Development| Relief| Humanitarian| Aid\\b| Cooperation| Presidency| authorities| nationals?\\b| citizens?\\b| nationality| National\\b| Region| regional| State\\b| communit| population| people| Cypriot| lira| Gulf| encephalitis| Army| Armed| Forces| Police|-language|[- ]speaking (?:countr|region|area|world|communit|populat|context|environment|africa|west|east|central|north|south|nation|state|people))";
/** Languages named as alternatives: "one of the following: French, Spanish", "either French or Spanish". */
const ANY_OF_MARK = /\b(?:(?:one|any) of the following|(?:one|any) of|either)\b/gi;
const LANG_CONTEXT = /\b(maitrise\w*|connaissances?|courant|exigences? linguistiques|competences? linguistiques|dominio|fluid[eo]z?\w*|conocimientos?|requisitos? (?:de )?idiomas?|fluencia|conhecimentos?|parl[ée]e?|bilingue|langues?\s*[:：]|idiomas?\s*[:：]|linguas?\s*[:：]|fluen\w*|proficien\w*|knowledge of|command of|written and (?:oral|spoken)|spoken and written|oral and written|bilingual|mother tongue|native speaker|language (?:skills?|requirements?|proficiency)|required|essential|mandatory|obligatory|must\s+(?:be\s+able\s+to\s+)?(?:speak|read|write|understand|communicate|be fluent|be proficient|have)|speak|speaks|speaking|spoken|desirable|an asset|advantage|preferred)\b|\blanguages?\s*[:：]/i;
/** Words that make a language a plus rather than a requirement ("… is an advantage", "Desirable: French"). */
const DESIRABLE_MARK = /\b(?:atouts?|souhait\w*|apprecie\w*|un plus|deseabl\w*|valorar\w*|valorad\w*|se valora|desejave\w*|diferencial|valorizad\w*|advantage\w*|advantageous|desirable|desired|assets?|preferred|preferabl[ey]|a plus|added value|nice to have|beneficial)\b/gi;
/** Words that make it a requirement ("… is required", "Essential: French"). */
const REQUIRED_MARK = /\b(?:requis[e]?|exige\w*|obligatoire|indispensable|essentiel\w*|requerid\w*|obligatori\w*|imprescindible|necesari\w*|obrigatori\w*|exigid\w*|essencia\w*|required|requirements?|essential|mandatory|must|necessary|indispensable)\b/gi;
/**
 * "another official UN language (Arabic, Chinese, French, Russian and Spanish)" and the like: a list
 * of the UN's official languages, any one of which counts, so it names no language the job needs.
 * The phrase is removed together with its list (in brackets, or after "such as", "e.g." …, which
 * detectLanguageRequirements has already written as "eg").
 */
const OTHER_UN_LANGUAGE =
  /\b(?:another|other|an additional|a second|a further|one of the other)\s+(?:official\s+)?(?:UN|U\.N\.|United Nations)\s+(?:official\s+)?languages?\b(?:\s*\([^)]*\)|,?\s*(?:such as|eg|ie|namely|including|like)\s+[^;.()]*?(?=\s+(?:is|are|would|will|an?|as)\b|[;.]|$))?/gi;

/**
 * A list of four or more of the UN's other official languages ("Arabic, Chinese, French, Russian and
 * Spanish", "the working languages of ICAO: …"): any one of them counts, so the list names no
 * language the job needs on its own.
 */
const UN_LANGUAGE_LIST = (() => {
  const l = "(?:Arabic|Chinese|French|Russian|Spanish|English)";
  const sep = "\\s*(?:,|;|/|\\band\\b|\\bor\\b|and\\/or)\\s*(?:,\\s*)?";
  return new RegExp(`\\b${l}(?:${sep}${l}){3,}\\b`, "gi");
})();

export type LanguageRequirements = { required: string[] | null; desirable: string[] | null };

/** "French or Spanish", "English, French and/or Spanish": languages joined by "or" (English included, so "English or French" counts). */
const OR_CHAIN = (() => {
  const lang = `(?:English|${ALL_LANGUAGE_NAMES.join("|")})`;
  return new RegExp(`\\b${lang}(?:\\s*,\\s*${lang})*\\s*,?\\s+(?:and\\/or|or)\\s+${lang}\\b`, "gi");
})();

/**
 * Languages (other than English) named in sentences about language requirements, split into
 * required and desirable. A language counts as desirable when the nearest marker after it in its
 * sentence (or, with none after it, the nearest one before it) is "advantage", "desirable", "an
 * asset", "preferred" and the like; otherwise it is required. A language named as one of several
 * alternatives ("German or Italian is required", "English and one of the following: French,
 * Spanish") is not required on its own, so it is kept with the desirable ones (any of them).
 * A language named both ways is required.
 */
export function detectLanguageRequirements(text: string): LanguageRequirements {
  const required = new Set<string>();
  const desirable = new Set<string>();
  // "e.g." and "i.e." don't end a sentence ("another UN language (e.g. Arabic, Chinese) is desirable").
  // Accents folded so French, Spanish and Portuguese wording matches ("maîtrise du français", "árabe").
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").replace(/\be\.g\./gi, "eg").replace(/\bi\.e\./gi, "ie");
  for (const raw of plain.split(/(?<=[.;!?])\s+|\n/)) {
    if (raw.length > 600 || !LANG_CONTEXT.test(raw)) continue;
    if (/\b(working|official) languages?\b/i.test(raw)) continue; // describes the organization, not the job
    const sentence = raw.replace(OTHER_UN_LANGUAGE, (m) => " ".repeat(m.length)).replace(UN_LANGUAGE_LIST, (m) => " ".repeat(m.length));
    const marks = [
      ...[...sentence.matchAll(DESIRABLE_MARK)].map((m) => ({ at: m.index ?? 0, desirable: true })),
      ...[...sentence.matchAll(REQUIRED_MARK)].map((m) => ({ at: m.index ?? 0, desirable: false })),
    ].sort((a, b) => a.at - b.at);
    // Where alternatives are named: after "one of the following" / "either", and within "French or Spanish".
    const anyOfFrom = [...sentence.matchAll(ANY_OF_MARK)].map((m) => m.index ?? 0);
    const orChains = [...sentence.matchAll(OR_CHAIN)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
    const isAlternative = (at: number) => anyOfFrom.some((from) => from < at) || orChains.some(([a, b]) => at >= a && at < b);
    for (const { lang, names } of LANGUAGE_NAMES) {
      // "French" but not "French Polynesia", nor "Spanish-speaking countries" (a place, not a language the job needs)
      for (const m of sentence.matchAll(new RegExp(`\\b(?:${names.join("|")})\\b${NOT_A_LANGUAGE_AFTER}`, "gi"))) {
        const at = m.index ?? 0;
        const mark = marks.find((k) => k.at > at) ?? [...marks].reverse().find((k) => k.at < at);
        (mark?.desirable || isAlternative(at) ? desirable : required).add(lang);
      }
    }
  }
  for (const l of required) desirable.delete(l);
  return { required: required.size ? [...required].sort() : null, desirable: desirable.size ? [...desirable].sort() : null };
}

/** Required languages (other than English) named in sentences about language requirements. */
export function detectLanguages(text: string): string[] | null {
  return detectLanguageRequirements(text).required;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
};

/**
 * Minimum years of experience from phrases like "a minimum of five (5) years of ... experience",
 * "5+ years experience", "3 years' relevant experience" or "Experience: 5 years minimum".
 * Without "of", at most two words may stand between "years" and "experience", none of them a
 * linking word ("2 years contract with experience in GIS" is a duration, not a requirement).
 */
export function detectExperienceYears(text: string): number | null {
  const N = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)";
  const years = `${N}(?:\\s*(?:-|–|to)\\s*\\d{1,2})?(?:\\s*\\(\\d{1,2}\\))?\\s*\\+?\\s*(?:or more\\s+)?years?(?:['’]s?)?`;
  const between = "(?:of\\s+(?:[\\w-]+\\s+){0,5}?|(?:(?!(?:with|and|or|in|on|for|to|the|a|an|as|at|by|from|contract|duration|period|assignment|appointment)\\b)[\\w-]+\\s+){0,2}?)";
  const forward = new RegExp(`\\b${years}\\s+${between}experience\\b`, "i");
  const backward = new RegExp(`\\bexperience\\s+of\\s+(?:at least|a minimum of|minimum|over)?\\s*${N}(?:\\s*\\(\\d{1,2}\\))?\\s*\\+?\\s*years?\\b`, "i");
  // "Experience: 5 years minimum", "Work experience: at least 3 years".
  const labelled = new RegExp(`\\bexperience\\s*[:：]\\s*(?:at least|a minimum of|minimum|min\\.?|over)?\\s*${N}(?:\\s*\\(\\d{1,2}\\))?\\s*\\+?\\s*years?\\b`, "i");
  const m = text.match(forward) ?? text.match(backward) ?? text.match(labelled);
  if (!m) return null;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1].toLowerCase()];
  return n !== undefined && n >= 0 && n <= 30 ? n : null;
}

const REMOTE_RE = /\b(remote|home[- ]?based|work from home|working from home|telework(ing)?|telecommut(e|ing)|t[ée]l[ée]travail|teletrabajo)\b/i;
/** A place that is itself remote ("Home based", "Fully Remote", "Anywhere", "Remote, worldwide", "Nairobi (home-based)"). */
const REMOTE_PLACE_RE = /^\s*(?:(?:fully|100%)\s+)?(?:remote|home[- ]?based|anywhere|work from home|telework(?:ing)?|teletrabajo|t[ée]l[ée]travail)\s*(?:$|[,/(–—-]|\b(?:or|and|with)\b)|[,(–—-]\s*(?:fully remote|home[- ]?based|remote(?: possible)?)\s*\)?\s*$/i;

export function isRemotePlace(place: string | null | undefined): boolean {
  return !!place && REMOTE_PLACE_RE.test(place);
}

/**
 * Place text as recruitment systems write it, made readable: letters garbled by a wrong encoding ("SÃ£o
 * Paulo" → "São Paulo"), country names written backwards ("Sudan Republic of South" → "South Sudan",
 * "Tanzania United Republic of" → "Tanzania"), and the country written twice ("Juba South Sudan, South
 * Sudan" → "Juba, South Sudan").
 */
export function tidyPlaceText(place: string): string {
  let t = fixMojibake(place);
  for (const [re, name] of INVERTED_COUNTRIES) t = t.replace(re, name);
  t = t.replace(/\s+/g, " ").trim();
  // "Juba South Sudan, South Sudan": the country before the last comma repeats the last part.
  const parts = t.split(/\s*,\s*/);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    const before = parts[parts.length - 2];
    if (last.length >= 4 && before.toLowerCase().endsWith(` ${last.toLowerCase()}`)) parts[parts.length - 2] = before.slice(0, before.length - last.length - 1).trim();
    t = parts.filter((p, i) => p && (i === 0 || p.toLowerCase() !== parts[i - 1].toLowerCase())).join(", ");
  }
  return t;
}

const INVERTED_COUNTRIES: [RegExp, string][] = [
  [/\bSudan,? (?:the )?Republic of South\b/gi, "South Sudan"],
  [/\bTanzania,? (?:the )?United Republic of\b/gi, "Tanzania"],
  [/\bCongo,? (?:the )?Democratic Republic of(?: the)?\b/gi, "Democratic Republic of the Congo"],
  [/\bKorea,? (?:the )?Republic of\b/gi, "South Korea"],
  [/\bIran,? (?:the )?Islamic Republic of\b/gi, "Iran"],
  [/\bMoldova,? (?:the )?Republic of\b/gi, "Moldova"],
  [/\bVenezuela,? (?:the )?Bolivarian Republic of\b/gi, "Venezuela"],
  [/\bBolivia,? (?:the )?Plurinational State of\b/gi, "Bolivia"],
  [/\bLao People'?s Democratic Republic\b/gi, "Laos"],
];

/** Text decoded with the wrong character set (UTF-8 read as Latin-1: "CÃ´te d'Ivoire"), decoded again. */
export function fixMojibake(s: string): string {
  if (!/[ÃÂ][\u0080-\u00BF]|Ã[\u00A0-\u00FF]/.test(s)) return s;
  try {
    // Only text that is all Latin-1 can be decoded again ("’" written as "â€™" holds characters above it: left as is).
    if ([...s].some((c) => c.charCodeAt(0) > 255)) return s;
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from([...s].map((c) => c.charCodeAt(0))));
  } catch {
    return s;
  }
}

/** Mission bases in one country that serve a mission in another ("Entebbe, DR Congo" is MONUSCO's base in Uganda). */
const CROSS_BORDER_BASES: Record<string, string> = { Entebbe: "UG", Brindisi: "IT" };

/** Names that are also common words, US states or personal names: trusted only in labelled fields. */
const AMBIGUOUS_PLACES = new Set(["georgia", "jordan", "chad", "guinea", "niger", "mali", "turkey", "panama", "lebanon"]);
const PLACEHOLDER_RE = /\b(unavailable|not available|tbd|tba|to be (?:determined|confirmed)|n\/?a|various|multiple|several|any|office|country office|headquarters|hq|field|global|worldwide|anywhere)\b/i;

/**
 * A title segment counts as a place only if it consists of place names and
 * nothing else ("Nairobi, Kenya" yes; "Paris Agreement" or "New Mexico" no).
 */
function placeOnly(segment: string): { countries: string[]; city: string | null } | null {
  let rest = ` ${normalizeForCompare(segment)} `;
  const countries: string[] = [];
  let city: string | null = null;
  for (const m of CITY_MATCHERS) {
    const hit = rest.match(m.re);
    if (hit && hit.index !== undefined) {
      city ??= m.value;
      rest = rest.slice(0, hit.index) + " " + rest.slice(hit.index + hit[0].length);
    }
  }
  for (const m of COUNTRY_MATCHERS) {
    const hit = rest.match(m.re);
    if (hit && hit.index !== undefined) {
      if (!countries.includes(m.value)) countries.push(m.value);
      rest = rest.slice(0, hit.index) + " " + rest.slice(hit.index + hit[0].length);
    }
  }
  if (!countries.length && !city) return null;
  const leftover = rest.replace(/\b(and|or|based|in|duty|station|with|travel|to)\b/g, " ").trim();
  if (leftover) return null;
  const words = normalizeForCompare(segment);
  if (!city && countries.length === 1 && AMBIGUOUS_PLACES.has(words)) return null;
  return { countries, city };
}

/** The place a title's last parts name ("Officer (NO-3), Maseru – Lesotho"): country code, city and the part as written. */
export function placeFromTitle(title: string): { countryCode: string | null; city: string | null; locationText: string | null } | null {
  const commaParts = title.split(/\s*,\s*/).slice(1);
  for (const seg of [...titleTailSegments(title), ...commaParts]) {
    const place = placeOnly(seg);
    if (place && (place.countries.length === 1 || place.city)) {
      const city = place.city;
      return { countryCode: place.countries.length === 1 ? place.countries[0] : city ? DUTY_STATIONS[city] ?? null : null, city, locationText: seg };
    }
  }
  // Anywhere in the title, when it names exactly one country ("CFRA Project BURUNDI", "(Ukraine Nationals Only)").
  // Not for a name that is also a word or a first name ("Chad Coordinator", "Jordan"), nor a place that only
  // contains a country's name ("New Mexico"). Cities only as a place part above ("Paris Agreement" is no place).
  const countries = findCountries(title);
  const ambiguous = [...AMBIGUOUS_PLACES].some((w) => new RegExp(`\\b${w}\\b`, "i").test(title)) || /\bnew mexico\b/i.test(title);
  if (countries.length === 1 && !ambiguous) return { countryCode: countries[0], city: null, locationText: null };
  return null;
}

/**
 * The title without a last part that only repeats where the post is ("Youth Participation Intern,
 * 6 months – Eswatini (formerly Swaziland), Eswatini"): the card shows the place anyway.
 */
export function withoutTrailingPlace(title: string): string {
  const m = title.match(/^(.{8,}?)\s+[–—-]\s+([^–—]{3,80})$/);
  if (!m) return title;
  // Without the bracketed notes, and each name once ("Eswatini (formerly Swaziland), Eswatini").
  const tail = [...new Set(m[2].replace(/\([^()]*\)/g, " ").split(",").map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean))].join(", ");
  return tail && placeOnly(tail) ? m[1].trim() : title;
}

/** Split a title into trailing segments that may hold a location, e.g. "Analyst - Nairobi, Kenya". */
/**
 * A known organization named in the title: "UNICEF: WASH Officer", "Officer – UNDP", "IOM – Administrative
 * Assistant", "UNDP Chief, HR Services", "CERN Junior Engineer".
 */
/**
 * An employer we don't know yet, named by the title's first word and confirmed by its own link:
 * "ECMWF Grants Specialist" applying on jobs.ecmwf.int, "CIFF Senior Manager" on apply.workable.com/ciff.
 * The word must be an address part (a host label or a recruitment-service account) exactly. Null otherwise.
 */
export function orgFromTitleAndLink(title: string, applyUrl: string | null | undefined): string | null {
  const word = title.match(/^([A-Z][A-Za-z]{1,11}|[A-Z]{2,8})(?=\s+[–—:-]?\s*\p{Lu})/u)?.[1];
  if (!word || !applyUrl || COMMON_TITLE_WORDS.has(word.toLowerCase())) return null;
  try {
    const u = new URL(applyUrl);
    const labels = u.hostname.toLowerCase().replace(/^www\./, "").split(".").flatMap((l) => [l, ...l.split("-")]);
    const account = /(^|\.)(smartrecruiters\.com|workable\.com|jobvite\.com|greenhouse\.io|lever\.co|bamboohr\.com)$/i.test(u.hostname)
      ? (u.pathname.split("/")[1] ?? "").toLowerCase() : "";
    const w = word.toLowerCase();
    return labels.includes(w) || account === w ? word : null;
  } catch {
    return null;
  }
}
/** First words of a title that are roles or kinds of post, never an employer. */
const COMMON_TITLE_WORDS = new Set(["senior", "junior", "head", "chief", "lead", "project", "programme", "program", "national", "international", "regional", "country", "field", "global", "deputy", "associate", "assistant", "officer", "consultant", "consultancy", "expert", "specialist", "manager", "director", "intern", "internship", "temporary", "short", "call", "roster", "vacancy", "vacancies", "jobs", "careers", "the", "new"]);

export function knownOrgFromTitle(title: string): KnownOrg | undefined {
  const prefix = title.match(/^([^:]{2,60}):\s/);
  let org = prefix ? knownOrgByName(prefix[1]) : undefined;
  if (!org) for (const seg of titleTailSegments(title)) { org = knownOrgByName(seg); if (org) break; }
  // "Project Associate at Transparency International (Secretariat)"
  if (!org) {
    const at = title.match(/\s(?:at|@)\s+(?:the\s+)?(\p{Lu}.{2,80})$/u)?.[1];
    if (at) org = knownOrgByName(at) ?? knownOrgByName(at.replace(/\s*\([^()]*\)\s*$/, ""));
  }
  if (!org) {
    const dashed = title.match(/^([^–—|:]{2,60}?)\s*[–—|]\s/)?.[1] ?? title.match(/^(\S{2,30})\s+-\s+/)?.[1];
    if (dashed) org = knownOrgByName(dashed);
    // A first word that is exactly an organization's name or short name, as written ("UNDP Chief",
    // "Jhpiego State Team Lead", "FHI 360 Administrative Associate"); case must match, so "Care
    // Coordinator" isn't CARE.
    const word = !org ? title.match(/^([A-Z][A-Za-z]{1,7}(?:\s\d{3})?)\s+(?=\p{Lu})/u)?.[1] : undefined;
    const cand = word ? knownOrgByName(word) : undefined;
    if (cand && [cand.name, cand.short, ...(cand.aliases ?? [])].includes(word)) org = cand;
    // A name of several words exactly as written, then the role: "World Bank E T Consultant",
    // "Save the Children REnew Coordinator", "Heifer International Asistente Administrativo".
    if (!org) {
      org = MULTIWORD_NAMES.find(([n]) => title.startsWith(`${n} `) && /^\p{Lu}/u.test(title.slice(n.length + 1)))?.[1];
    }
  }
  return org;
}

/**
 * An employer named by the reference code in a title: "Administrative Officer – EUAA/2026/CA/008",
 * "Cedefop/2026/07/AD: …", "Ref. eu-LISA/26/TA/AD10/21.1", "F4E/TA/AST4/2026/0300", "(26/EJ/08)" (Eurojust).
 */
export function orgFromTitleCodes(title: string): KnownOrg | undefined {
  if (/\(\d{2}\/EJ\/\d{1,3}\)/.test(title)) return knownOrgByName("Eurojust");
  for (const m of title.matchAll(/(?:^|[\s(–—:.])([A-Za-z][A-Za-z0-9-]{2,11})\/(?=[A-Z0-9]{2})/g)) {
    // Not a pair of names such as "UN/EU Relations" or "ICC/ICTY": a code goes on with a number or a contract code.
    if (!/^(?:\d|(?:CA|TA|AD|AST|SNE|FG|CAST|TRAINEE)\b)/i.test(title.slice(m.index! + m[0].length))) continue;
    const org = knownOrgByName(m[1]);
    if (org) return org;
  }
  return undefined;
}

/**
 * The employer a vacancy's own page or description names most, for a listing nothing else names. Only the
 * page's opening part is read (where the employer presents the post), so a funder or partner named further on
 * ("financed by the World Bank") doesn't count. Names are counted longest first and each match is then blanked,
 * so "United Nations Development Programme" counts for UNDP and not also for "United Nations". Full names and
 * names of several words, and one-word names of 5 letters or more ("Europol"), written as in the list; short
 * acronyms are left out ("WHO WE ARE"), and so is a bare "United Nations" (it is in every UN body's name and
 * boilerplate). Only when one organization is named at least twice and more often than any other.
 */
let ORG_TEXT_PATTERNS: { org: KnownOrg; re: RegExp; len: number }[] | null = null;
const TEXT_HEAD_CHARS = 4000;
const NOT_A_TEXT_CLUE = new Set(["united nations", "un secretariat"]);

export function orgFromText(text: string | null | undefined): KnownOrg | undefined {
  if (!text) return undefined;
  ORG_TEXT_PATTERNS ??= KNOWN_ORGS.flatMap((org) =>
    [...new Set([org.name, org.short, ...(org.aliases ?? [])].map((n) => n?.trim()).filter((n): n is string =>
      !!n && !NOT_A_TEXT_CLUE.has(n.toLowerCase()) && (/\s/.test(n) ? n.length >= 8 : n.length >= 5 && !/^[A-Z0-9-]+$/.test(n))))]
      .map((name) => ({ org, len: name.length, re: new RegExp(`(?<![\\p{L}\\d])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "gu") })),
  ).sort((a, b) => b.len - a.len);
  let head = text.slice(0, TEXT_HEAD_CHARS);
  const counts = new Map<KnownOrg, number>();
  for (const { org, re } of ORG_TEXT_PATTERNS) {
    head = head.replace(re, (m) => {
      counts.set(org, (counts.get(org) ?? 0) + 1);
      return " ".repeat(m.length);
    });
  }
  const [top, next] = [...counts].sort((a, b) => b[1] - a[1]);
  return top && top[1] >= 2 && (!next || top[1] > next[1]) ? top[0] : undefined;
}

function titleTailSegments(title: string): string[] {
  const parts = title.split(/\s[-–—|]\s|\s\/\s|\(|\)/).map((p) => p.trim()).filter(Boolean);
  return parts.length > 1 ? parts.slice(1) : [];
}

/** "(France)" after a territory ("Nouméa, New Caledonia (France)"): the administering country, not where the post is. */
const ADMINISTERING_COUNTRY_RE = /\s*\((?:France|United Kingdom|UK|Netherlands|United States(?: of America)?|USA|Denmark|Norway|Australia|New Zealand|China)\)/gi;

export function stripAdministeringCountry(text: string): string {
  return text.replace(ADMINISTERING_COUNTRY_RE, "");
}

/**
 * A stored listing's country worked out again with the current rules, from what is stored: the
 * location text (the territory, not the administering country in brackets), else a title segment
 * that is only a place ("Analyst - Nairobi, Kenya"), else a known duty station in either. Returns
 * the country code when exactly one country is named, null when none or several (the importer then
 * keeps no single country). Used by scripts/reclassify.ts for listings no longer re-read by a sync.
 */
export function countryFromStoredPlace(title: string, locationText: string | null): string | null {
  const loc = locationText ? stripAdministeringCountry(locationText) : "";
  let countries = loc ? findCountries(loc) : [];
  let city: string | null = loc ? findCity(loc) : null;
  if (countries.length === 0) {
    for (const seg of titleTailSegments(title)) {
      const place = placeOnly(seg);
      if (place && place.countries.length) { countries = place.countries; break; }
      if (place?.city) city ??= place.city;
    }
  }
  if (countries.length === 1) return countries[0];
  if (countries.length === 0 && city) return DUTY_STATIONS[city] ?? null;
  return null;
}

// ── Main ─────────────────────────────────────────────────────

/**
 * A posting date the text labels ("Posted Date : 11/10/2026 00:00:00 AM" month first, as UN Careers writes it;
 * "Date posted: 3 December 2026"): a Date, or null. Only a date in the last year and not in the future.
 */
export function labelledPostedDate(text: string, now = Date.now()): Date | null {
  const m = text.match(/\b(?:posted date|date posted|posting date|posted on|date of posting|publication date|date of publication|date of issue|issue date|date de publication|fecha de publicaci[oó]n)\s*[:：]?\s*([^\n]{0,40})/i);
  if (!m) return null;
  const us = m[1].match(/^(\d{1,2})\/(\d{1,2})\/(20\d\d)\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)\b/i);
  const day = us && +us[1] <= 12 && +us[2] <= 31 ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : findDate(m[1]);
  if (!day) return null;
  const t = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(t.getTime()) || t.getTime() > now + 36 * 3600_000 || t.getTime() < now - 366 * 86_400_000 ? null : t;
}

export function normalizeItem(raw: RawItem, feed: FeedContext): NormalizedJob {
  const title = cleanTitle(oneLine(raw.title)).slice(0, 300);
  if (!title) throw new ItemSkipped("Item has no title");
  if (isJunkTitle(title) || isJunkTitle(oneLine(raw.title))) throw new ItemSkipped("Title is a placeholder, not a vacancy's name");
  if (IMPORT_SETTINGS.skipTitlePatterns.some((re) => re.test(title))) throw new ItemSkipped("Looks like a tender or supplier call, not a job");

  const sourceUrl = pickApplyUrl(raw.links);
  if (!sourceUrl) throw new ItemSkipped("Item has no link to the original vacancy");
  const sourceHost = hostOf(sourceUrl);
  if (IMPORT_SETTINGS.excludedSourceHosts.some((h) => endsWithHost(sourceHost, [h]))) throw new ItemSkipped("Source not used on this site (Import settings: excludedSourceHosts)");

  const bodyHtml = raw.contentHtml || raw.summaryHtml || "";
  // Job-board items: link to the employer's own application page, never to the board.
  let applyUrl = sourceUrl;
  if (isListingSite(sourceHost)) {
    const employer = findEmployerLink(bodyHtml, title);
    if (!employer && allLinks(bodyHtml).some((u) => endsWithHost(hostOf(u), PROCUREMENT_HOSTS))) throw new ItemSkipped("Links to a procurement notice (tender), not a job");
    if (!employer) throw new ItemSkipped("Job-board listing without a link to the employer's own vacancy (for example, apply by email)");
    applyUrl = employer;
  }
  if (endsWithHost(hostOf(applyUrl), PROCUREMENT_HOSTS)) throw new ItemSkipped("Links to a procurement notice (tender), not a job");
  if (isBareFrontPage(applyUrl)) throw new ItemSkipped("Links only to a website's front page, not the vacancy");
  const applyHost = hostOf(applyUrl);
  const text = htmlToText(bodyHtml);
  const head = text.slice(0, 4000); // labelled facts sit near the top

  // Organization
  let orgName: string | null = null;
  const labelledRaw = labelled(head, ORG_LABELS, 120);
  const labelledOrg = labelledRaw && !isUnitCode(labelledRaw) ? labelledRaw : null;
  const hostOrg = knownOrgByHost(applyHost) ?? knownOrgByAtsPath(applyUrl);
  const authorOrg = knownOrgByName(raw.author);
  const sourceOrg = knownOrgByName(raw.sourceTitle?.replace(/\b(jobs?|careers?|vacanc(y|ies)|opportunities|rss|feed)\b/gi, ""));
  const titleOrg = knownOrgFromTitle(title) ?? orgFromTitleCodes(title);

  // UN Careers names the hiring entity under "Department/Office" ("United Nations Environment
  // Programme"): it wins over the site's own name (UN Secretariat) when it is a known organization.
  const deptRaw = labelled(head, ["department/office", "department / office", "department or office"], 120);
  const deptOrg = deptRaw ? knownOrgByName(deptRaw) : null;

  if (feed.defaultOrganization) orgName = feed.defaultOrganization;
  else if (deptOrg) orgName = deptOrg.name;
  else if (labelledOrg) orgName = labelledOrg;
  else if (hostOrg) orgName = hostOrg.name;
  else if (authorOrg) orgName = authorOrg.name;
  else if (titleOrg) orgName = titleOrg.name;
  else if (sourceOrg) orgName = sourceOrg.name;
  else if (raw.author && ORGISH.test(raw.author) && raw.author.length <= 120) orgName = raw.author;
  else orgName = orgFromTitleAndLink(title, applyUrl);
  const organization = orgName ? toOrgRef(orgName) : null;
  if (organization && !organization.website) {
    organization.website = findOrgWebsite(organization.name, organization.short, [applyUrl, ...allLinks(bodyHtml)]);
  }

  // Location
  const rawLocLabel = labelled(head, LOCATION_LABELS, 160, true);
  const locLabel = rawLocLabel ? tidyPlaceText(rawLocLabel) : null;
  const countryLabel = labelled(head, COUNTRY_LABELS, 120, true);
  const cityLabel = labelled(head, CITY_LABELS, 60);
  let countryCode: string | null = null;
  let city: string | null = null;
  let locationText: string | null = locLabel ?? ([cityLabel, countryLabel].filter(Boolean).join(", ") || null);

  // "Martinique (France)", "Greenland (Denmark)": the territory, not the administering country
  const fromLabels = stripAdministeringCountry([locLabel, countryLabel].filter(Boolean).join(" ; "));
  let countries = fromLabels ? findCountries(fromLabels) : [];
  if (countries.length === 0) {
    // A feed tag counts only when the whole tag is a country name ("Kenya", not "Jordan Smith").
    const tagCountries = raw.categories
      .map((c) => ({ tag: normalizeForCompare(c), found: findCountries(c) }))
      .filter(({ tag, found }) => found.length === 1 && COUNTRY_NAMES.get(tag) === found[0])
      .map(({ found }) => found[0]);
    countries = [...new Set(tagCountries)];
  }
  let countryFromTitle = false;
  if (countries.length === 0) {
    for (const seg of titleTailSegments(title)) {
      const place = placeOnly(seg);
      if (place && place.countries.length) { countries = place.countries; countryFromTitle = true; if (!locationText) locationText = seg; break; }
    }
    // Still nothing: one country named anywhere in the title, or a duty station ("CFRA Project BURUNDI").
    if (countries.length === 0 && !locationText) {
      const t = placeFromTitle(title);
      if (t?.countryCode) { countries = [t.countryCode]; countryFromTitle = true; }
    }
  }
  let knownCity: string | null = null;
  if (cityLabel || locLabel) knownCity = findCity((cityLabel ?? locLabel)!);
  else for (const seg of titleTailSegments(title)) {
    const place = placeOnly(seg);
    if (place?.city) { knownCity = place.city; if (!locationText) locationText = seg; break; }
  }
  // "Duty Station: PARIS" with "(Côte d'Ivoire)" in the title: the labelled duty station decides the country.
  const labelledCityCountry = knownCity && (cityLabel || locLabel) ? DUTY_STATIONS[knownCity] : undefined;
  if (countryFromTitle && labelledCityCountry && !countries.includes(labelledCityCountry)) {
    countries = [labelledCityCountry];
    if (locationText && findCountries(locationText).length) locationText = locLabel ?? null;
  }
  if (cityLabel && !PLACEHOLDER_RE.test(cityLabel)) city = oneLine(cityLabel).slice(0, 80);
  else if (knownCity) city = knownCity;
  else if (locLabel && countries.length === 1) {
    // "Duty station: Kandahar, Afghanistan" → city is the part before the country
    const first = locLabel.split(/[,;/]/)[0].trim();
    if (first && findCountries(first).length === 0 && !REMOTE_RE.test(first) && first.length <= 60 && !PLACEHOLDER_RE.test(first)) city = first;
  }

  if (countries.length > 1 && countryLabel && findCountries(countryLabel).length > 1) {
    // keep the source's order ("Argentina, Bolivia, Brazil")
    const ordered = [...new Set(countryLabel.split(/[,;]/).flatMap((part) => findCountries(part)))];
    locationText = (ordered.length === countries.length ? ordered : countries).map((c) => countryByCode(c)?.name ?? c).join(", ").slice(0, 200);
  }
  // A mission's base abroad ("Duty Station: Entebbe, Democratic Republic of the Congo"): the base's own country.
  if (knownCity && CROSS_BORDER_BASES[knownCity] && countries.length === 1 && countries[0] !== CROSS_BORDER_BASES[knownCity] && locLabel && new RegExp(`\\b${knownCity}\\b`, "i").test(locLabel)) {
    countries = [CROSS_BORDER_BASES[knownCity]];
    locationText = `${knownCity}, ${countryByCode(countries[0])?.name ?? countries[0]}`;
  }
  if (countries.length === 1) countryCode = countries[0];
  else if (countries.length === 0 && knownCity) countryCode = DUTY_STATIONS[knownCity] ?? null;
  // WHO's unit field names the country office ("AF_COD Democratic Republic of Congo").
  if (!countryCode && countries.length === 0 && !locationText && labelledRaw && isUnitCode(labelledRaw)) {
    const unitCountry = findCountries(labelledRaw.replace(/^\S+\s+/, ""));
    if (unitCountry.length === 1) countryCode = unitCountry[0];
  }
  // several countries → keep the source's wording, no single country

  if (!locationText && knownCity) locationText = knownCity;
  // Nothing in the feed: the place Workday writes in the job's address.
  if (!countryCode && !locationText) {
    const wd = placeFromWorkdayUrl(applyUrl);
    if (wd) { countryCode = wd.countryCode; city = city ?? wd.city; locationText = wd.locationText; }
  }

  // Remote
  const remoteSource = [title, locLabel, labelled(head, TYPE_LABELS, 80), ...raw.categories].filter(Boolean).join(" | ");
  const isRemote = REMOTE_RE.test(remoteSource) || isRemotePlace(locLabel) || isRemotePlace(locationText) ? true : null;

  // Type, grade, reference
  const typeLabel = labelled(head, TYPE_LABELS, 80);
  const jobType = detectJobType([title, typeLabel ?? ""].join(" | "));
  const grade = detectGrade(title, labelled(head, GRADE_LABELS, 30));
  const refLabel = labelled(head, REF_LABELS, 40);
  const refMatch = refLabel?.match(/[A-Za-z0-9][A-Za-z0-9\-/_.]{2,39}/);
  const reference = refMatch && /\d/.test(refMatch[0]) ? refMatch[0] : null;

  // Requirements stated in the text (read even when the description itself isn't republished)
  const { required: languages, desirable: desirableLanguages } = detectLanguageRequirements(text);
  const minExperienceYears = detectExperienceYears(text);

  // Dates
  let publishedAt = parseFeedDate(raw.published) ?? parseFeedDate(raw.updated);
  if (publishedAt && publishedAt.getTime() > Date.now() + 36 * 3600_000) publishedAt = null; // future dates are not trusted
  // The employer's own posting date, when the text gives one ("Posted Date : 11/10/2026 00:00:00 AM"), and it is
  // earlier: the feed's date is when the feed (or a board) picked the vacancy up.
  const statedPosted = labelledPostedDate(head);
  if (statedPosted && (!publishedAt || statedPosted.getTime() < publishedAt.getTime())) publishedAt = statedPosted;
  // A labelled closing date near the top first, then in the title, then anywhere in the text ("Application
  // deadline: 22 November 2026" at the end of a long ICRC posting).
  let deadline = extractDeadline(head) ?? extractDeadline(title) ?? (text.length > head.length ? extractDeadline(text.slice(head.length - 200, 60_000)) : null);
  if (deadline) {
    const ref = publishedAt ?? new Date();
    const d = new Date(`${deadline}T00:00:00Z`).getTime();
    if (d < ref.getTime() - 7 * 86400_000 || d > ref.getTime() + 400 * 86400_000) deadline = null; // implausible
  }

  // Content (only what the feed's policy allows)
  const policy = feed.contentPolicy;
  let summary: string | null = null;
  let descriptionHtml: string | null = null;
  if (policy === "excerpt" || policy === "full") {
    // Without a job board's own wording ("This position is no longer open.", hidden on its page for open listings too).
    const plain = stripBoardSummary(htmlToText(stripBoardText(raw.summaryHtml || raw.contentHtml || "")));
    summary = plain ? excerpt(plain, IMPORT_SETTINGS.excerptLength) : null;
  }
  if (policy === "full" && bodyHtml) {
    // Capped without breaking the markup (a plain slice could cut a tag in half or leave tags open).
    // Without what a job board added to the employer's text (src/lib/board-text.ts).
    const cleaned = stripBoardText(sanitizeDescriptionMax(bodyHtml, 60_000));
    descriptionHtml = cleaned.length > 20 ? cleaned : null;
  }

  const category = detectCategory(title);
  const urlHash = sha256(canonicalizeUrl(sourceUrl));

  // Fingerprint for cross-site duplicates. With a vacancy number, organization + number identifies
  // the post; otherwise title + organization + at least two of (deadline, place).
  const place = countryCode ?? (city ? normalizeForCompare(city) : null);
  const fingerprint = !organization
    ? null
    : reference
      ? sha256(["ref", organization.slug, reference.toUpperCase()].join("|"))
      : deadline && place
        ? sha256(["t", normalizeForCompare(title), organization.slug, deadline, place].join("|"))
        : null;

  const titleNorm = ` ${normalizeForCompare(title)} `;
  const extras = [organization?.short ?? organization?.name, city ?? countryByCode(countryCode)?.name]
    .filter((x): x is string => !!x && !titleNorm.includes(` ${normalizeForCompare(x)} `));
  // The slug leaves out a reference number at the start of the title (titleForSlug); old URLs still
  // work, since a job page is found by the id at the end of its URL and redirects to the current slug.
  // The title shown and used in the address: without the organization's name when the source added it.
  const known = organization ? knownOrgByName(organization.name) : undefined;
  // "International Union for Conservation of Nature (IUCN)": the short name in brackets counts too.
  const bracketed = [orgName, organization?.name].map((n) => n?.match(/\(([A-Z][A-Za-z0-9&-]{1,9})\)\s*$/)?.[1]);
  const orgless = organization ? stripOrgFromTitle(title, [orgName, organization.name, organization.short, ...bracketed, ...(known?.aliases ?? [])]) : title;
  const shownTitle = withoutTrailingPlace(orgless);
  const slugBase = [titleForSlug(shownTitle, reference), ...extras].join(" ");

  return {
    title: shownTitle,
    slug: slugify(slugBase, 90),
    organization,
    countryCode,
    city,
    locationText: locationText ? tidyPlaceText(oneLine(locationText)).slice(0, 200) : null,
    isRemote,
    category,
    jobType,
    grade,
    languages,
    desirableLanguages,
    minExperienceYears,
    reference,
    summary,
    descriptionHtml,
    contentPolicy: policy,
    applyUrl,
    applyHost,
    sourceHost,
    urlHash,
    fingerprint,
    publishedAt,
    deadline,
    guid: raw.guid,
    sourceTitle: raw.sourceTitle ? oneLine(raw.sourceTitle).slice(0, 200) : null,
  };
}
