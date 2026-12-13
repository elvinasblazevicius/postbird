/**
 * Turns one raw feed item into a structured job. Every field is taken
 * from the item itself (title, labelled lines in the text, feed tags,
 * link domain). When a value isn't clearly present it stays null and
 * the site shows "Not specified".
 */
import { CATEGORIES, OTHER_CATEGORY } from "@/config/categories";
import { COUNTRIES, countryByCode } from "@/config/countries";
import { DUTY_STATIONS, HEADQUARTERS_LINKS } from "@/config/cities";
import { KNOWN_ORGS, type KnownOrg } from "@/config/organizations";
import { LANGUAGE_ALIASES, LANGUAGES } from "@/config/regions";
import { IMPORT_SETTINGS } from "@/config/import";
import { stripBoardText } from "@/lib/board-text";
import { escapeRegExp, excerpt, htmlToText, normalizeForCompare, oneLine, sanitizeDescriptionMax, slugify } from "@/lib/text";
import { extractDeadline, numericOrderFor, parseFeedDate } from "./dates";
import type { RawItem } from "./parse";
import { cleanTitle, stripOrgFromTitle, titleForSlug } from "./title";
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

/** Does a short text name towns we know, or a town and a country, in more than one country ("Rome; Geneva", "Geneva or Nairobi", "Paris, Kenya")? */
export function placesDisagree(text: string): boolean {
  let s = ` ${normalizeForCompare(text)} `;
  const codes = new Set<string>();
  for (const m of CITY_MATCHERS) {
    const hit = s.match(m.re);
    if (!hit || hit.index === undefined) continue;
    if (!AMBIGUOUS_CITIES.test(m.value) && DUTY_STATIONS[m.value]) codes.add(DUTY_STATIONS[m.value]);
    s = s.slice(0, hit.index) + " ".repeat(hit[0].length) + s.slice(hit.index + hit[0].length);
  }
  for (const c of findCountries(s)) codes.add(c);
  return codes.size > 1;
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
export function knownOrgByAtsPath(url: string): KnownOrg | undefined {
  try {
    const u = new URL(url);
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
 * Words of the formal country names Workday writes after the short one, often cut short by the
 * address's length: "Congo-The-Democratic-Republic-Of-The", "Haiti-The-Republic-Of",
 * "Nigeria-The-Federal-RepO", "Congo-The-Dem-RepOf", "Sudan-Republic-of-South".
 */
const FORMAL_NAME_WORD = /^(?:the|of|democratic|dem|federal|united|islamic|arab|bolivarian|people'?s|republic|rep|repo|repof|south)$/i;
/** "United States", "USA" or "US" as a whole part of the address: a US address, where "Georgia", "New Jersey" and "New Mexico" are states. */
const US_CONTEXT = /(?:^|\s)(?:united states(?: of america)?|usa|us)(?=\s|$)/i;
/** Countries whose names are also US states or parts of their names: in a US address, read only with a town we know there. */
const ALSO_A_US_STATE = new Set(["GE", "JE", "MX"]);

/**
 * "Kinshasa Congo" + "The Democratic Republic Of The": the town and the country from Workday's long
 * form. The tail tells the two Congos, the two Sudans and the two Koreas apart; null when the words
 * before it don't end with exactly one country's name.
 */
function workdayLongCountry(words: string[]): { code: string; rest: string[] } | null {
  let k = words.length;
  while (k > 0 && FORMAL_NAME_WORD.test(words[k - 1])) k--;
  if (k === words.length || k === 0) return null;
  const tail = words.slice(k).join(" ").toLowerCase();
  if (!/\b(?:republic|rep|repo|repof)\b/.test(tail) && !/\bthe (?:democratic|federal|united|islamic)$/.test(tail)) return null;
  const head = words.slice(0, k);
  for (let n = Math.min(4, head.length); n >= 1; n--) {
    const name = head.slice(head.length - n).join(" ");
    let code = COUNTRY_NAMES.get(normalizeForCompare(name));
    if (!code) continue;
    if (/^congo$/i.test(name)) code = /\bdem/.test(tail) ? "CD" : "CG";
    else if (/^sudan$/i.test(name)) code = /\bsouth\b/.test(tail) ? "SS" : "SD";
    else if (/^korea$/i.test(name)) code = /\bdem|people/.test(tail) ? "KP" : "KR";
    return countryByCode(code) ? { code, rest: head.slice(0, head.length - n) } : null;
  }
  return null;
}

/**
 * The place Workday writes in a job's address (…/job/Bukavu-Democratic-Republic-of-the-Congo/Title_JR123,
 * …/job/USA-Washington-DC/…, …/job/Denver-CO-USA/…, …/job/Kinshasa-Congo-The-Democratic-Republic-Of-The/…),
 * for listings whose feed gives none. Only when it names exactly one country. Pure, so it is unit-tested.
 */
export function placeFromWorkdayUrl(url: string): { countryCode: string; city: string | null; locationText: string } | null {
  const seg = url.match(/myworkday(?:jobs|site)\.com\/.*?\/job\/([^/?#]+)\/[^/?#]+/i)?.[1];
  if (!seg) return null;
  let raw: string;
  try { raw = decodeURIComponent(seg); } catch { return null; }
  const words = raw.replace(/[-_+]+/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  let code: string;
  let rest: string[] | null = null;
  const joined = words.join(" ");
  // "US" only as a word of its own, as Workday writes it ("US-GA-Atlanta", "Denver-CO-USA").
  const usAddress = US_CONTEXT.test(joined);
  const long = usAddress ? null : workdayLongCountry(words);
  if (long) { code = long.code; rest = long.rest; }
  else {
    const all = findCountries(joined);
    // More than one country's name ("Atlanta Georgia United States", "Newark New Jersey United States"): none, not a guess.
    if (all.length !== 1) return null;
    code = all[0];
    // The country is at one end of the address, as a whole name: last ("Democratic Republic of the Congo",
    // "USA"; Workday's "Egypt Republic of" without its tail) or first ("USA-Washington-DC", "Kenya-Nairobi",
    // "Jordan-Amman"). What is left is the place within it. A country's name in the middle settles nothing.
    const ws = words.length > 2 && /^republic$/i.test(words[words.length - 2]) && /^of$/i.test(words[words.length - 1]) ? words.slice(0, -2) : words;
    const isCountry = (part: string[]) => part.length > 0 && COUNTRY_NAMES.get(normalizeForCompare(part.join(" "))) === code;
    for (let n = ws.length; n >= 1 && !rest; n--) {
      if (isCountry(ws.slice(ws.length - n))) rest = ws.slice(0, ws.length - n);
      else if (isCountry(ws.slice(0, n))) rest = ws.slice(n);
    }
    if (!rest) return null;
  }
  // "New Mexico", "New Jersey": the word before the country's name makes it another place.
  if (rest.length && /^new$/i.test(rest[rest.length - 1])) return null;
  // In an address that says "United States", "USA" or "US", Georgia, Jersey and Mexico are the country only
  // with a town we know there (Workday writes a state's name the same way as a country's).
  if (usAddress && ALSO_A_US_STATE.has(code)) {
    const town = findCity(rest.join(" "));
    if (!town || DUTY_STATIONS[town] !== code) return null;
  }
  // A town we know in another country settles nothing ("Atlanta-Georgia", "Paris-Kenya").
  const townThere = rest.length ? findCity(rest.join(" ")) : null;
  if (townThere && !AMBIGUOUS_CITIES.test(townThere) && DUTY_STATIONS[townThere] && DUTY_STATIONS[townThere] !== code) return null;
  const country = countryByCode(code)?.name ?? code;
  // "Denver CO": a US state or province code after the town.
  const state = rest.length > 1 && /^[A-Z]{2}$/.test(rest[rest.length - 1]) ? rest.pop()! : null;
  const place = rest.join(" ").trim();
  // A duty station we know is written our way ("Port au Prince" → "Port-au-Prince").
  const known = place ? findCity(place) : null;
  const town = known && normalizeForCompare(known) === normalizeForCompare(place) ? known : place;
  const city = state === "DC" && /^washington$/i.test(place) ? "Washington DC" : town && town.length <= 30 && !NOT_A_TOWN.test(town) && (town === known || !findCountries(town).length) ? town : null;
  return { countryCode: code, city, locationText: [town, state, country].filter(Boolean).join(", ") };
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

/**
 * The value on the line after a label that stands alone on its line, the way recruitment systems lay
 * out their fields without a colon ("Staff Member / Affiliate Type" then "UNOPS LICA6", UNHCR on Workday).
 */
function nextLineValue(text: string, labels: string[], maxLen = 60): string | null {
  const m = text.match(new RegExp(`(?:^|\\n)[ \\t]*(?:${labels.join("|")})[ \\t]*(?:\\([^)\\n]{0,40}\\))?[ \\t]*[:：]?[ \\t]*\\n+[ \\t]*([^\\n]{1,${maxLen}})[ \\t]*(?=\\n|$)`, "i"));
  return m ? m[1].trim() : null;
}

const LOCATION_LABELS = ["primary location", "duty stations?", "duty station\\(s\\)", "duty locations?", "place of work", "post location", "location\\(s\\)", "locations?", "job location", "work location", "place of assignment", "place of performance", "lieu d['’]affectation", "lugar de destino", "country of assignment"];
/** Place labels whose value may stand on the next line (UNOPS: "Duty Station(s)" then "Wau"; Council of Europe: "Duty station" then "Strasbourg"). */
const LOCATION_LINE_LABELS = ["duty stations?", "duty station\\(s\\)", "duty locations?", "primary location", "location", "place of work", "place of assignment"];
const COUNTRY_LABELS = ["duty station country", "countr(?:y|ies)", "pays", "pa[ií]s"];
const CITY_LABELS = ["duty station city", "city", "ville", "ciudad"];
const ORG_LABELS = ["organi[sz]ation", "hiring organi[sz]ation", "agency", "employer", "entity", "organisme", "organismo"];
const GRADE_LABELS = ["grade", "grade level", "position grade", "level", "post level", "category and level"];
/** Labels whose value is on the next line (UNHCR's Workday fields): the staff grade, or the affiliate contract ("UNOPS LICA6"). */
const GRADE_LINE_LABELS = ["grade", "position grade", "staff member ?/ ?affiliate type"];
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
const UN_EU_GRADE_SOURCE = `USG|ASG|${EU_GRADE_SOURCE}|D-?[12]|P-?[1-7]|NO-?[A-E]|G-?[1-7]|GS-?[1-7]|FS-?[1-7]|SB-?[1-5]|SC-?(?:1[01]|[1-9])|LICA-?\\d{1,2}|IICA-?[1-4]|NPSA-?\\d{1,2}|IPSA-?\\d{1,2}|ICS-?\\d{1,2}`;
/**
 * A grade as the last word of a title part, after the role ("IT Operations Assistant G5, Dushanbe",
 * "Investigations Officer P4", "Communications Officer SC-8 | East Jerusalem", "Aviation Officer NOA",
 * as WFP writes its titles). Only the forms that are grades and nothing else: not "G7" or "P5"
 * (groups of countries), and never the first word.
 */
const TITLE_END_GRADE_RE = /^.*\p{L}[)\]]?\s+(P-?[1-4]|D-?[12]|G-?[2-6]|GS-?[2-7]|NO-?[A-D]|SC-?(?:1[01]|[1-9])|FS-?[3-7])$/u;
/** Words a name of a group or body follows ("to the G5", "of the G20"): what comes after them is a name, not a grade. */
const NOT_BEFORE_A_GRADE = /^(?:the|to|of|for|and|with|at|in|on|from|by)$/i;
/** Job words a bare "G5" (WFP: "IT Operations Assistant G5") follows as a grade. */
const ROLE_BEFORE_G = /^(?:assistant|associate|clerk|officer|secretary|driver|technician|operator|guard|storekeeper|accountant|translator|interpreter|cashier|receptionist|mechanic|messenger|cleaner|cook|nurse|aide|attendant|coordinator|supervisor|specialist|analyst|administrator|support|agent|keeper|worker|monitor)$/i;

/**
 * The grade a title part ends with (TITLE_END_GRADE_RE), or null. A bare grade written without a hyphen
 * or space ("G5", "P4") counts only after a job word, never after "the", "to", "of"…: "Liaison Officer to
 * the G5" names the G5 Sahel group, not a grade. A bare "G" grade needs a job word right before it
 * ("Assistant G5"); with a hyphen or space ("G-5", "G 5") the grade is written as one.
 */
function endGradeOf(segment: string): string | null {
  const m = segment.match(TITLE_END_GRADE_RE);
  if (!m) return null;
  const grade = m[1];
  if (/-/.test(grade)) return grade;
  const before = segment.slice(0, segment.length - grade.length).trim().split(/\s+/).pop()?.replace(/[)\]]$/, "") ?? "";
  if (NOT_BEFORE_A_GRADE.test(before)) return null;
  if (/^G\d$/i.test(grade) && !ROLE_BEFORE_G.test(before)) return null;
  return grade;
}

/** On a "Grade:" line only: also the World Bank Group's GA to GK and the African Development Bank's PL1 to PL8. */
const GRADE_RE = new RegExp(`\\b(${UN_EU_GRADE_SOURCE}|G[A-K]|PL-?[1-8])\\b`);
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
  // The African Development Bank's professional levels, as it writes them ("PL5").
  if (/^PL[- ]?[1-8]$/.test(u)) return `PL${u.slice(-1)}`;
  const m = u.match(/^(USG|ASG|NO|GS|FS|SB|SC|LICA|IICA|NPSA|IPSA|ICS|D|P|G)[- ]?(\w+)$/);
  if (!m) return u;
  if (m[1] === "USG" || m[1] === "ASG") return m[1];
  return `${m[1]}-${m[2]}`;
}

/** The grade from a "Grade:" line, a title segment that is only a grade ("(P-3)", "- AD 6"), or an EU grade anywhere in the title. */
export function detectGrade(title: string, gradeLabel: string | null): string | null {
  const segments = [...title.matchAll(/\(([^)]{1,20})\)/g)].map((m) => m[1])
    .concat(title.split(/\s[-–—|]\s|,|\/|\s\|\s/))
    .map((x) => x.trim());
  const titleGrade = segments.find((x) => TITLE_SEGMENT_GRADE_RE.test(x));
  const endGrade = titleGrade ? null : segments.map((x) => endGradeOf(x)).find(Boolean) ?? null;
  const m = (gradeLabel && gradeLabel.match(GRADE_RE)) || (titleGrade ? titleGrade.match(TITLE_SEGMENT_GRADE_RE) : null) || title.match(EU_TITLE_GRADE_RE) || (endGrade ? [endGrade, endGrade] : null);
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
const LANG_CONTEXT = /\b(maitrise\w*|connaissances?|courant|exigences? linguistiques|competences? linguistiques|dominio|fluid[eo]z?\w*|conocimientos?|requisitos? (?:de )?idiomas?|fluencia|conhecimentos?|parl[ée]e?|bilingue|langues?\s*[:：]|idiomas?\s*[:：]|linguas?\s*[:：]|fluen\w*|proficien\w*|knowledge of|command of|written and (?:oral|spoken)|spoken and written|oral and written|bilingual|mother tongue|native speaker|language (?:skills?|requirements?|proficiency)|required|essential|mandatory|obligatory|must\s+(?:be\s+able\s+to\s+)?(?:speak|read|write|understand|communicate|be fluent|be proficient|have)|speak|speaks|speaking|spoken|desirable|an asset|advantage|preferred|to learn|learning)\b|\blanguages?\s*[:：]/i;
/** Words that make a language a plus rather than a requirement ("… is an advantage", "Desirable: French"). */
const DESIRABLE_MARK = /\b(?:atouts?|souhait\w*|apprecie\w*|un plus|deseabl\w*|valorar\w*|valorad\w*|se valora|desejave\w*|diferencial|valorizad\w*|advantage\w*|advantageous|desirable|desired|assets?|preferred|preferabl[ey]|a plus|added value|nice to have|beneficial)\b/gi;
/**
 * "…, with a commitment to learn French": a language to be learnt is not one the post requires. It
 * applies only to the language (or the languages joined to it: "to learn French or German") that
 * follows "to learn", never to others in the sentence ("Fluency in French and willingness to learn
 * English are required" requires French).
 */
const TO_BE_LEARNT_BEFORE = new RegExp(`\\b(?:to (?:learn|acquire|study)|learning|acquiring)\\s+(?:(?:the|some|basic)\\s+)?(?:(?:English|${ALL_LANGUAGE_NAMES.join("|")})(?:\\s*,\\s*|\\s+(?:and|or|and\\/or)\\s+))*$`, "i");
/** A line that ends a list by saying what its items are: "will be considered as strong assets.", "would be an advantage". */
const LIST_VERDICT = /^\s*(?:(?:these|those|all of these)\s+)?(?:will|would|shall|are|is|may)\b[^:：]{0,100}\b(?:assets?|advantages?|advantageous|a plus|desirable|preferred|beneficial|required|essential|mandatory)\W*$/i;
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
  const lines = plain.split("\n");
  /**
   * What a list's own frame says of its items, when an item says nothing itself (EEAS: "Furthermore:"
   * … "knowledge of Spanish." and then, after the list, "will be considered as strong assets."): the
   * line right after the list's items that says what they are. Nothing else frames a language: a
   * heading above ("Desirable:") is not read, since what stands under it is not certain.
   */
  const frameOf = (lineIndex: number): boolean | null => {
    const verdictOf = (l: string) => {
      const d = l.search(DESIRABLE_MARK), r = l.search(REQUIRED_MARK);
      DESIRABLE_MARK.lastIndex = 0; REQUIRED_MARK.lastIndex = 0;
      return d >= 0 && r < 0 ? true : r >= 0 && d < 0 ? false : null;
    };
    for (let i = lineIndex + 1; i < Math.min(lines.length, lineIndex + 8); i++) {
      const l = lines[i].trim();
      if (!l) continue;
      // The first line after the list that is not an item: a verdict on the list, or the end of the frame.
      if (LIST_VERDICT.test(l)) return verdictOf(l);
      if (/[:：]$/.test(l) || l.length > 400) break;
    }
    return null;
  };
  let lineIndex = -1;
  for (const [raw, li] of lines.flatMap((line, i) => line.split(/(?<=[.;!?])\s+/).map((x) => [x, i] as [string, number]))) {
    lineIndex = li;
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
        const toBeLearnt = TO_BE_LEARNT_BEFORE.test(sentence.slice(0, at));
        // No word of its own on whether it is needed: what the list it stands in says of its items.
        const framed = !mark && !toBeLearnt ? frameOf(lineIndex) : null;
        (toBeLearnt || mark?.desirable || framed === true || isAlternative(at) ? desirable : required).add(lang);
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

/** Remote as a way of working; never "remote sensing", "remote monitoring", "remote areas", "remotely piloted". */
const REMOTE_RE = /\b(remote(?![- ](?:sensing|monitoring|areas?|communit\w*|locations?|sites?|regions?|islands?|access|control|villages?|districts?|rural))|home[- ]?based|work from home|working from home|telework(ing)?|telecommut(e|ing)|t[ée]l[ée]travail|teletrabajo)\b/i;

/** Names that are also common words, US states or personal names: trusted only in labelled fields. */
const AMBIGUOUS_PLACES = new Set(["georgia", "jordan", "chad", "guinea", "niger", "mali", "turkey", "panama", "lebanon"]);
const PLACEHOLDER_RE = /\b(unavailable|not available|tbd|tba|to be (?:determined|confirmed)|n\/?a|various|multiple|several|any|office|country office|headquarters|hq|field|global|worldwide|anywhere)\b/i;

/**
 * What a source writes where the place should be when there is no single one: "Off Site" (PAHO),
 * "Multiple Duty Station" (INTERPOL), "Organisation-wide" (Council of Europe), "As indicated in
 * Annex 1" (EEAS). Never a town, and no country is read from it.
 */
const NO_PLACE_RE = /^\s*(?:off[- ]?site|multiple (?:duty )?(?:stations?|locations?)|various(?: (?:duty )?(?:stations?|locations?))?|organi[sz]ation[- ]wide|worldwide|global|as indicated\b.*|see (?:annex|below|vacancy)\b.*|to be (?:determined|confirmed)|tbd|tbc|n\/?a|not applicable|unavailable)\s*$/i;
/** A unit of the employer, not a place ("Business Analysis Team, SGIS", "General Legal Section, OLA"). */
const UNIT_WORD_RE = /\b(?:team|section|division|unit|department|branch|directorate|bureau|secretariat|service|sector|cluster|programme|program|group)\b/i;

/** Only placeholders: every part of "Multiple Duty Station, Multiple Duty Station", "Off Site", "Various Locations". */
export function isPlaceholderPlace(value: string | null | undefined): boolean {
  const parts = (value ?? "").trim().split(/\s*[,;/|]\s*/).filter(Boolean);
  return parts.length > 0 && (parts.every((p) => NO_PLACE_RE.test(p) || /^multiple duty stations?/i.test(p)) || NO_PLACE_RE.test((value ?? "").trim()));
}

/** A place text without its placeholder parts ("Various locations, Kenya" → "Kenya"); null when nothing is left; unchanged when it has none. */
export function withoutPlaceholderParts(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  const parts = v.split(/\s*[,;]\s*/).filter(Boolean);
  const kept = parts.filter((p) => !NO_PLACE_RE.test(p) && !/^multiple duty stations?/i.test(p));
  if (kept.length === parts.length) return v;
  return kept.length ? kept.join(", ") : null;
}

/** Duty-station names shared by places in different countries: never a country on their own. */
export const AMBIGUOUS_CITIES = /^(valencia|san jos[eé]|santiago|c[oó]rdoba|m[eé]rida|le[oó]n|san juan|victoria|kingston|georgetown|hamilton|tripoli|santa cruz|la paz|barcelona|cartagena|granada|toledo|alexandria|san fernando|trinidad|concepci[oó]n|salamanca|jalal-?abad)(?!\p{L})/iu;

/** The US states (and DC), for "Lebanon, New Hampshire" and "Paris, Texas": a state there means the United States, never the country of the same name. */
const US_STATES = new Set(["alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "florida", "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan", "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new hampshire", "new jersey", "new mexico", "new york state", "north carolina", "north dakota", "ohio", "oklahoma", "oregon", "pennsylvania", "rhode island", "south carolina", "south dakota", "tennessee", "texas", "utah", "vermont", "virginia", "washington state", "west virginia", "wisconsin", "wyoming", "district of columbia"]);
/** The states' two-letter codes that are not also a country's code ("TX", but not "GA", Gabon, or "CA", Canada). */
const US_STATE_CODES = new Set(["AK", "AZ", "CT", "FL", "HI", "IA", "KS", "KY", "MI", "MO", "NH", "NJ", "NM", "NV", "NY", "OH", "OK", "OR", "RI", "TX", "UT", "VT", "WA", "WI", "WV", "WY", "DC"]);
/** "US", "U.S.", "USA" as a part on its own. */
const US_PART = /^(?:u\.?\s?s\.?(?:\s?a\.?)?|united states(?: of america)?)$/i;

/** Does a place text have a US state after a comma ("Lebanon, New Hampshire", "Paris, TX")? "Georgia" counts unless a town we know in Georgia comes first. */
export function usStateAfterComma(value: string): boolean {
  const parts = value.split(/\s*[,;/|]\s*/).map((p) => p.trim()).filter(Boolean);
  return parts.slice(1).some((p) => {
    const n = normalizeForCompare(p);
    if (n === "georgia") { const town = findCity(parts[0]); return !(town && DUTY_STATIONS[town] === "GE"); }
    return US_STATES.has(n) || US_STATE_CODES.has(p);
  });
}

/**
 * The country (and town) a short place text names for certain, or null. Each part (split on ",", ";",
 * "/", "|" and dashes) counts only when the WHOLE part is a place name ("Brussels", "Belgium", "Nairobi
 * Kenya"): "San José del Guaviare" is not San José, and "Niger Delta" is not Niger. A town found in
 * several countries ("Tripoli", "Santiago", "Valencia") names none on its own. All towns and countries
 * named, joined by any of those or by "or", "and", "&", must be in exactly one country: "Rome; Geneva",
 * "Geneva or Nairobi" name no single place. Two towns in one country give the country and no town. A US
 * state after a comma ("Lebanon, New Hampshire", "Paris, Texas") means the United States, or nothing
 * when that is not said: never the country of the same name ("Georgia" after a comma counts as the
 * country only with a town we know there: "Tbilisi, Georgia").
 */
export function certainPlace(value: string | null | undefined): { countryCode: string; city: string | null } | null {
  // Notes in brackets are not part of the name ("KARSHI (Karshkadarya region)", "Geneva (hybrid)").
  const v = (value ?? "").replace(/\([^()]*\)/g, " ").replace(/\s+/g, " ").trim().replace(/[.;]+$/, "");
  if (!v || v.length > 120 || !isPlaceText(v)) return null;
  const countries = new Set<string>();
  const towns = new Set<string>();
  let ambiguousTown = false;
  let usState = false;
  let georgiaAfterComma = false;
  const parts = v.split(/\s*[,;/|]\s*|\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
  for (const [i, part] of parts.entries()) {
    const norm = normalizeForCompare(part);
    if (US_PART.test(part)) { countries.add("US"); continue; }
    // After a comma, a US state: the United States, never the country of the same name.
    if (i > 0) {
      if (norm === "georgia") { georgiaAfterComma = true; continue; }
      if (US_STATES.has(norm) || US_STATE_CODES.has(part)) { usState = true; continue; }
    }
    // In a labelled place a part that is exactly a country's name is that country ("Lebanon", "Niger", "Georgia").
    const exact = COUNTRY_NAMES.get(norm);
    if (exact) { countries.add(exact); continue; }
    const whole = placeOnly(part);
    if (!whole) continue;
    for (const c of whole.countries) countries.add(c);
    for (const t of whole.cities) {
      towns.add(t);
      if (AMBIGUOUS_CITIES.test(t)) ambiguousTown = true;
    }
  }
  // Every town we know is in its own country: towns and countries must all agree.
  const townCountries = new Set([...towns].filter((t) => !AMBIGUOUS_CITIES.test(t)).map((t) => DUTY_STATIONS[t]).filter(Boolean));
  if (georgiaAfterComma) {
    // "Tbilisi, Georgia" is the country; "Atlanta, Georgia" or a town we don't know is not said for certain.
    if (townCountries.size === 1 && townCountries.has("GE")) countries.add("GE");
    else return null;
  }
  if (usState) {
    if (countries.size === 0 && townCountries.size === 0) return null; // "Springfield, Illinois": not said in so many words
    countries.add("US");
  }
  const all = new Set([...countries, ...townCountries]);
  if (all.size !== 1) return null;
  // A town several countries share, beside another town, settles nothing ("Santiago or Lima").
  if (ambiguousTown && towns.size > 1) return null;
  const code = [...all][0];
  // A town several countries share counts only with its country named ("San José, Costa Rica").
  if (ambiguousTown && countries.size === 0) return null;
  const city = towns.size === 1 ? [...towns][0] : null;
  return { countryCode: code, city };
}

/**
 * What is kept of a stored place that is not one (tidy.ts for listed rows, enrich.ts for what a page gave). Pure, so it is unit-tested; null when nothing changes.
 *  - A placeholder word goes, the country stays: "Various locations, Kenya" → "Kenya" (the import
 *    writes the same, so the two never undo each other).
 *  - A unit's name ("Business Analysis Team, SGIS") goes; the country it came with, if any, stays.
 *  - The country goes only with a value that is nothing but a placeholder and names no country
 *    ("Off Site" filed under the United States by the recruitment system).
 */
export function tidiedPlace(r: { city: string | null; location_text: string | null; country_code: string | null }): { city: string | null; location_text: string | null; country_code: string | null; emptied: boolean } | null {
  const text = r.location_text || null;
  const city = r.city || null;
  const newText = text ? (isPlaceText(text) ? withoutPlaceholderParts(text) : null) : null;
  const newCity = city && (isPlaceholderPlace(city) || !isPlaceText(city)) ? null : city;
  // Nothing but a placeholder, and no country named in it: the country did not come from the place.
  const stated = `${text ?? ""} ${city ?? ""}`.trim();
  const emptied = Boolean(stated) && (text ? isPlaceholderPlace(text) : isPlaceholderPlace(city)) && findCountries(stated).length === 0;
  const country = emptied ? null : r.country_code;
  if (newText === text && newCity === city && country === r.country_code) return null;
  return { city: newCity, location_text: newText, country_code: country, emptied };
}

const PLACE_LINE = /(?:^|\n)[ \t]*(?:duty stations?|duty station\(s\)|duty locations?|primary location|location(?:\(s\))?|place of work|place of assignment|place (?:and date )?of employment)[ \t]*(?:\([^)\n]{0,30}\))?[ \t]*(?:[:：][ \t]*\n{0,2}|\n{1,2})[ \t\u200e\u200f]*([^\n]{2,120})/gi;

/**
 * A place a vacancy's text states under a place label anywhere in it (not only among the facts at its
 * top), on the label's line or the next: "Location: TAJ - OSCE Programme Office in Dushanbe, Dushanbe"
 * under "Additional Information", the EEAS's "Location" / "Brussels".
 * Kept only when it is certain (certainPlace in extract.ts): a short value whose parts are whole place
 * names and that names exactly one country, or a duty station we know that no other country shares.
 * "Organisation-wide", "Multiple Duty Station", a unit's name, "Niger Delta", "San José del Guaviare"
 * and "Tripoli" on its own give no place.
 */
export function explicitPlace(text: string): { countryCode: string; city: string | null; locationText: string } | null {
  PLACE_LINE.lastIndex = 0;
  for (let m = PLACE_LINE.exec(text); m; m = PLACE_LINE.exec(text)) {
    const value = m[1].trim().replace(/[.;]+$/, "");
    const place = certainPlace(value);
    if (!place) continue;
    const name = countryByCode(place.countryCode)?.name ?? place.countryCode;
    return { countryCode: place.countryCode, city: place.city, locationText: place.city ? `${place.city}, ${name}` : value.length <= 60 ? value : name };
  }
  return null;
}


/**
 * The town in a Workday vacancy address ("…/job/Phnom-Srok--Cambodia/…", "…/job/Kralanh/…"), for a
 * listing that has its country but no town: what is left of the place part without the country's
 * name, when it is a plain town name (no office, region, "remote", "Off Site" or the like). The
 * import and the tidy pass (tidyTowns) both use it, so they never undo each other.
 */
export function townFromWorkdayUrl(url: string | null | undefined, countryCode: string): string | null {
  if (!/myworkdayjobs\.com\/.*\/job\//i.test(url ?? "")) return null;
  let seg = "";
  try { seg = decodeURIComponent((url ?? "").match(/\/job\/([^/?#]+)\/[^/?#]+/)?.[1] ?? ""); } catch { return null; }
  const country = countryByCode(countryCode)?.name ?? "";
  let town = seg.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (country) town = town.replace(new RegExp(`\\s*${escapeRegExp(country)}\\s*$`, "i"), "").trim();
  town = town.replace(/\s+(?:USA|US|UK|Vietnam|DRC)$/i, "").replace(/\s+[A-Z]{2}$/, "").replace(/\s+(?:AP|GMD|Operations Office|Office|Zone)$/i, "").trim();
  // Only a plain town name: no country left over, no remote or regional wording, not a placeholder, not too long.
  if (!town || town.length > 30 || /\d|remote|cluster|region|national|country|multiple/i.test(town) || /^(nord|sud|north|south|east|west|centre|center)\b/i.test(town) || town.toLowerCase() === country.toLowerCase()) return null;
  if (!isPlaceText(town) || findCountries(town).length) return null;
  return town;
}

/** The headquarters a vacancy's own address names (HEADQUARTERS_LINKS in src/config/cities.ts), or null. */
export function headquartersFromLink(url: string | null | undefined): { city: string; country: string } | null {
  try {
    const u = new URL(url ?? "");
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const rule = HEADQUARTERS_LINKS.find((h) => (host === h.host || host.endsWith(`.${h.host}`)) && h.path.test(u.pathname));
    return rule && DUTY_STATIONS[rule.city] === rule.country ? { city: rule.city, country: rule.country } : null;
  } catch {
    return null;
  }
}

/**
 * Is a labelled "location" really a place? False for the placeholders of NO_PLACE_RE and for a
 * unit's name that names no country or known duty station.
 */
export function isPlaceText(value: string | null | undefined): boolean {
  const v = (value ?? "").trim();
  if (!v || isPlaceholderPlace(v)) return false;
  if (UNIT_WORD_RE.test(v) && !findCountries(v).length && !findCity(v)) return false;
  return true;
}

/**
 * A title segment counts as a place only if it consists of place names and
 * nothing else ("Nairobi, Kenya" yes; "Paris Agreement" or "New Mexico" no).
 */
function placeOnly(segment: string): { countries: string[]; city: string | null; cities: string[] } | null {
  let rest = ` ${normalizeForCompare(segment)} `;
  const countries: string[] = [];
  let city: string | null = null;
  const cities: string[] = [];
  for (const m of CITY_MATCHERS) {
    const hit = rest.match(m.re);
    if (hit && hit.index !== undefined) {
      city ??= m.value;
      cities.push(m.value);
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
  return { countries, city, cities };
}

/** The place a title's last parts name ("Officer (NO-3), Maseru – Lesotho"): country code, city and the part as written. */
export function placeFromTitle(title: string): { countryCode: string | null; city: string | null; locationText: string | null } | null {
  const commaParts = title.split(/\s*,\s*/).slice(1);
  for (const seg of [...titleTailSegments(title), ...commaParts]) {
    const place = placeOnly(seg);
    if (place && (place.countries.length === 1 || place.city)) {
      // A town several countries share ("Santiago", "Tripoli", "Valencia", "San José") names a country only
      // with its country named beside it; towns in different countries ("Geneva or Nairobi") name none.
      if (place.countries.length !== 1 && place.cities.some((c) => AMBIGUOUS_CITIES.test(c))) continue;
      const townCountries = new Set(place.cities.filter((c) => !AMBIGUOUS_CITIES.test(c)).map((c) => DUTY_STATIONS[c]).filter(Boolean));
      if (new Set([...place.countries, ...townCountries]).size > 1) continue;
      const city = place.cities.length === 1 ? place.city : null;
      return { countryCode: place.countries.length === 1 ? place.countries[0] : city ? DUTY_STATIONS[city] ?? null : [...townCountries][0] ?? null, city, locationText: seg };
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
    const at = title.match(/\s(?:at|@)\s+(\p{Lu}.{2,80})$/u)?.[1];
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

/** Inoreader's item for a watched web page that changed ("Inoreader has detected a change in the selected text."): never a vacancy. */
export function isPageChangeNotice(text: string | null | undefined): boolean {
  return /^\s*Inoreader has detected a change\b/i.test((text ?? "").slice(0, 300));
}

/** Lines a source's template left empty ("Staffing Exercise : undefined", "Grade : null"), dropped from the text. */
const EMPTY_FIELD_LINE = /^[ \t]*[\p{L}][\p{L} /()&'’-]{1,40}?[ \t]*[:：][ \t]*(?:undefined|null|NaN)[ \t]*$/gimu;
export function withoutEmptyFields(text: string): string {
  return text.replace(EMPTY_FIELD_LINE, "").replace(/\n{3,}/g, "\n\n");
}
/** The same in a stored description: a paragraph, list item or line that is only "Label : undefined". */
export function stripEmptyFields(html: string): string {
  const empty = "[\\p{L}][\\p{L} /()&'’-]{1,40}?\\s*(?:</(?:strong|b|em|span)>\\s*)?[:：]\\s*(?:</(?:strong|b|em|span)>\\s*)?(?:undefined|null|NaN)";
  return html
    .replace(new RegExp(`<(p|li|div|tr)\\b[^>]*>\\s*(?:<(?:strong|b|em|span|td|th)\\b[^>]*>\\s*)*${empty}\\s*(?:</(?:strong|b|em|span|td|th)>\\s*)*</\\1>`, "giu"), "")
    .replace(new RegExp(`(^|<br\\s*/?>|\\n)\\s*${empty}\\s*(?=<br\\s*/?>|\\n|</p>|$)`, "giu"), "$1");
}

/**
 * A staff appointment said in words the contract-type list doesn't know: UNESCO's "Type of contract :
 * Project Appointment" and the IMF's "shall be filled by a 3-year Term appointment" / "… Contractual
 * appointment" are time-limited staff posts, listed as fixed-term like the others. Only from the
 * contract-type line or that sentence, never from a title.
 */
export function staffAppointment(typeLabel: string | null, text: string): string | null {
  if (typeLabel && /^\s*(?:project appointment|contractual(?: appointment)?|term appointment)\b/i.test(typeLabel)) return "Fixed-term";
  if (/\b(?:shall|will|to) be filled (?:by|through|on) an? (?:[\w-]+ ){0,3}?(?:term|contractual) appointment\b/i.test(text.slice(0, 20_000))) return "Fixed-term";
  return null;
}

/**
 * What a UNICEF vacancy address says: jobs.unicef.org/jobs/{title}-{vacancy number}-{posting office}.
 * `remote` when the title part says remote or home-based; `conflict` when the title part names a
 * country and the posting office is in another (the office that posted it is not where the work is).
 */
export function unicefLinkPlace(url: string | null | undefined): { remote: boolean; conflict: boolean; officeCountries: string[] } | null {
  const m = (url ?? "").match(/^https?:\/\/jobs\.unicef\.org\/(?:[a-z]{2}-[a-z]{2}\/)?jobs\/([a-z0-9-]+?)-(\d{6})-([a-z-]+)\/?(?:[?#]|$)/i);
  if (!m) return null;
  const words = (x: string) => x.replace(/-/g, " ");
  // "…-2-months-remote": said at the end of the title part, where UNICEF puts the place and duration (not "remote-sensing-specialist").
  // The last word of the title part, where UNICEF writes the place and the duration ("…-2-months-remote",
  // "…-remote-11-months"), never a word inside the role ("remote-monitoring-officer", "remote-sensing-specialist").
  const remote = /(?:^|-)(?:remote|home-based|homebased|telecommuting|work-from-home)(?:-(?:\d+|months?|days?|weeks?|part-time|full-time))*$/i.test(m[1]);
  const titleCountries = findCountries(words(m[1]));
  const officeCountries = findCountries(words(m[3]));
  return { remote, conflict: titleCountries.length > 0 && officeCountries.length > 0 && !titleCountries.some((c) => officeCountries.includes(c)), officeCountries };
}

// ── Main ─────────────────────────────────────────────────────

export function normalizeItem(raw: RawItem, feed: FeedContext): NormalizedJob {
  const title = cleanTitle(oneLine(raw.title)).slice(0, 300);
  if (!title) throw new ItemSkipped("Item has no title");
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
  const applyHost = hostOf(applyUrl);
  if (IMPORT_SETTINGS.excludedEmployerHosts.some((h) => endsWithHost(applyHost, [h]))) throw new ItemSkipped("Employer outside this site's scope (Import settings: excludedEmployerHosts)");
  const text = withoutEmptyFields(htmlToText(bodyHtml));
  // Inoreader's notice that a watched web page changed: the page's text, not a vacancy.
  if (isPageChangeNotice(text)) throw new ItemSkipped("A notice that a web page changed, not a vacancy");
  const head = text.slice(0, 4000); // labelled facts sit near the top

  // Organization
  let orgName: string | null = null;
  const labelledRaw = labelled(head, ORG_LABELS, 120);
  const labelledOrg = labelledRaw && !isUnitCode(labelledRaw) ? labelledRaw : null;
  const hostOrg = knownOrgByHost(applyHost) ?? knownOrgByAtsPath(applyUrl);
  const authorOrg = knownOrgByName(raw.author);
  const sourceOrg = knownOrgByName(raw.sourceTitle?.replace(/\b(jobs?|careers?|vacanc(y|ies)|opportunities|rss|feed)\b/gi, ""));
  const titleOrg = knownOrgFromTitle(title);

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
  // A labelled place counts only when it is one ("Off Site", "Multiple Duty Station" and a unit's name are not).
  // With the value on the line after its label, only a place we can tell: a country or a known duty station.
  const sameLine = labelled(head, LOCATION_LABELS, 160, true);
  const nextLine = sameLine ? null : nextLineValue(head, LOCATION_LINE_LABELS, 80);
  const locLabel = sameLine && isPlaceText(sameLine) ? sameLine : nextLine && certainPlace(nextLine) ? nextLine : null;
  const countryLabel = labelled(head, COUNTRY_LABELS, 120, true);
  const cityLabel = labelled(head, CITY_LABELS, 60);
  let countryCode: string | null = null;
  let city: string | null = null;
  let locationText: string | null = locLabel ?? ([cityLabel, countryLabel].filter(Boolean).join(", ") || null);

  // "Martinique (France)", "Greenland (Denmark)": the territory, not the administering country
  const fromLabels = stripAdministeringCountry([locLabel, countryLabel].filter(Boolean).join(" ; "));
  let countries = fromLabels ? findCountries(fromLabels) : [];
  // A labelled place in several countries ("Atlanta, Georgia": a US town and a country's name), or with a
  // US state after a comma ("Lebanon, New Hampshire"), names no other country: none rather than a wrong one.
  if (locLabel && countries.length === 1 && countries[0] !== "US" && (placesDisagree(locLabel) || usStateAfterComma(locLabel))) countries = [];
  // The labelled place itself, when it is certain, settles the country: "Port of Spain, Trinidad and Tobago"
  // is not also Spain, and "Location: Nairobi" is Kenya whatever countries the title lists (tidy.ts reads a
  // stored place the same way).
  if (countries.length !== 1 && locLabel) {
    const sure = certainPlace(locLabel);
    if (sure) countries = [sure.countryCode];
  }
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
  if (cityLabel || locLabel) {
    knownCity = findCity((cityLabel ?? locLabel)!);
    // Towns (or a town and a country) in different countries ("Rome; Geneva", "Geneva or Nairobi"): no town, no country.
    if (knownCity && (placesDisagree((cityLabel ?? locLabel)!) || usStateAfterComma((cityLabel ?? locLabel)!))) knownCity = null;
    // A name several countries share ("San José", "Tripoli", "Santiago", "Valencia") settles nothing without
    // its country: "Duty station: San José del Guaviare" is not San José, Costa Rica.
    if (knownCity && AMBIGUOUS_CITIES.test(knownCity) && countries.length === 0) knownCity = null;
  } else for (const seg of titleTailSegments(title)) {
    const place = placeOnly(seg);
    // A town several countries share ("… – Tripoli") names no country unless one is named ("Tripoli, Libya").
    if (place?.city && AMBIGUOUS_CITIES.test(place.city) && countries.length === 0) break;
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
    if (first && findCountries(first).length === 0 && !REMOTE_RE.test(first) && first.length <= 60 && !PLACEHOLDER_RE.test(first) && !isPlaceholderPlace(first)) city = first;
  }

  if (countries.length > 1 && countryLabel && findCountries(countryLabel).length > 1) {
    // keep the source's order ("Argentina, Bolivia, Brazil")
    const ordered = [...new Set(countryLabel.split(/[,;]/).flatMap((part) => findCountries(part)))];
    locationText = (ordered.length === countries.length ? ordered : countries).map((c) => countryByCode(c)?.name ?? c).join(", ").slice(0, 200);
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
  // "Various locations, Kenya": the country stays, the placeholder goes (tidy.ts does the same to stored rows).
  if (locationText) locationText = withoutPlaceholderParts(locationText);
  if (city && isPlaceholderPlace(city)) city = null;
  // The steps below are the ones the tidy pass applies to stored listings (src/lib/feeds/tidy.ts and the
  // end of the import), in the same order, so what tidy fills in the import does not empty again.
  // No place among the facts at the top: one the text labels further down.
  if (!countryCode && !locationText && !city) {
    const stated = explicitPlace(text);
    if (stated) { countryCode = stated.countryCode; city = stated.city; locationText = stated.locationText; }
  }
  // Nothing in the feed: the place Workday writes in the job's address.
  if (!countryCode && !locationText) {
    const wd = placeFromWorkdayUrl(applyUrl);
    if (wd) { countryCode = wd.countryCode; city = city ?? wd.city; locationText = wd.locationText; }
  }
  // A country and no town: the town the title names, or the one in its Workday address, when it is in that country.
  if (countryCode && !city) {
    const named = placeFromTitle(title);
    city = named?.city && named.countryCode === countryCode && !AMBIGUOUS_CITIES.test(named.city) ? named.city : townFromWorkdayUrl(applyUrl, countryCode);
  }
  // Still none: an address its employer places at headquarters (the EEAS's "…-eeas-headquarters-…").
  if (!countryCode && !locationText && !city) {
    const hq = headquartersFromLink(applyUrl);
    if (hq) { countryCode = hq.country; city = hq.city; locationText = `${hq.city}, ${countryByCode(hq.country)?.name ?? hq.country}`; }
  }

  // Remote
  const remoteSource = [title, locLabel, labelled(head, TYPE_LABELS, 80), ...raw.categories].filter(Boolean).join(" | ");
  let isRemote = REMOTE_RE.test(remoteSource) ? true : null;
  // UNICEF's address says more than a shortened title: "…-addis-ababa-ethiopia-2-months-remote-597524-united-states-new-york"
  // is remote work for Addis Ababa, posted by an office in New York.
  const unicef = unicefLinkPlace(applyUrl);
  if (unicef?.remote) {
    isRemote = true;
    if (unicef.conflict && countryCode && unicef.officeCountries.includes(countryCode)) { countryCode = null; city = null; locationText = null; }
  }
  // An organization all of whose posts are at one site (KNOWN_ORGS' `site`, e.g. CERN in Geneva): a listing
  // with no place at all, and not remote, is there (the end of the import does the same for stored listings).
  if (!isRemote && !countryCode && !locationText && !city) {
    const site = organization ? knownOrgByName(organization.name)?.site : undefined;
    if (site) { countryCode = site.country; city = site.city; }
  }

  // Type, grade, reference
  const typeLabel = labelled(head, TYPE_LABELS, 80);
  const jobType = detectJobType([title, typeLabel ?? ""].join(" | ")) ?? staffAppointment(typeLabel, text);
  const grade = detectGrade(title, labelled(head, GRADE_LABELS, 30) ?? nextLineValue(head, GRADE_LINE_LABELS, 30));
  const refLabel = labelled(head, REF_LABELS, 40);
  const refMatch = refLabel?.match(/[A-Za-z0-9][A-Za-z0-9\-/_.]{2,39}/);
  const reference = refMatch && /\d/.test(refMatch[0]) ? refMatch[0] : null;

  // Requirements stated in the text (read even when the description itself isn't republished)
  const { required: languages, desirable: desirableLanguages } = detectLanguageRequirements(text);
  const minExperienceYears = detectExperienceYears(text);

  // Dates
  let publishedAt = parseFeedDate(raw.published) ?? parseFeedDate(raw.updated);
  if (publishedAt && publishedAt.getTime() > Date.now() + 36 * 3600_000) publishedAt = null; // future dates are not trusted
  const dateOrder = numericOrderFor(applyHost);
  let deadline = extractDeadline(head, dateOrder) ?? extractDeadline(title, dateOrder);
  // More than about a year ahead, or a year behind, is not a closing date (a contract's end, a typing
  // slip). Any other labelled closing date in the past is kept, however recent the feed's date: an item
  // found after its closing date is imported as closed, and a feed that dates an edit today never makes a
  // closed vacancy open with no closing date. (The feed's date is when the item last changed, not when the
  // vacancy was published, so it can't tell a posting date from a closing date; extractDeadline's label
  // rules do. sync.ts also never reopens a closed listing whose item stops giving its date.)
  if (deadline) {
    const d = new Date(`${deadline}T00:00:00Z`).getTime();
    const ref = (publishedAt ?? new Date()).getTime();
    if (d < Math.min(ref, Date.now()) - 365 * 86400_000 || d > ref + 400 * 86400_000) deadline = null;
  }

  // Content (only what the feed's policy allows)
  const policy = feed.contentPolicy;
  let summary: string | null = null;
  let descriptionHtml: string | null = null;
  if (policy === "excerpt" || policy === "full") {
    const plain = withoutEmptyFields(htmlToText(raw.summaryHtml || raw.contentHtml || ""));
    summary = plain ? excerpt(plain, IMPORT_SETTINGS.excerptLength) : null;
  }
  if (policy === "full" && bodyHtml) {
    // Capped without breaking the markup (a plain slice could cut a tag in half or leave tags open).
    // Without what a job board added to the employer's text (src/lib/board-text.ts).
    const cleaned = stripEmptyFields(stripBoardText(sanitizeDescriptionMax(bodyHtml, 60_000)));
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
    locationText: locationText ? oneLine(locationText).slice(0, 200) : null,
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
