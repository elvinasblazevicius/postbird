/**
 * How well a vacancy fits a CV, from 0 to 100, with the reasons shown next to it. Pure, so it is
 * unit-tested; the vectors come from the matching job (run.ts).
 *
 * The model's similarity alone is a poor score: between any CV and any vacancy in this field it
 * lies in a narrow band (about 0.78 to 0.90), so it is ranked against all open vacancies for the
 * same CV (the median vacancy scores 35, the top half percent 95), then adjusted for what the
 * vacancy states and the CV shows: the degree, the years of experience and the languages.
 */
import { countryByCode } from "@/config/countries";
import { DEGREE_NAME, DEGREE_RANK, JOB_DEGREE, type CvFacts } from "./facts";

/** `level` (AI matching, ai.ts): met, partly met, missing, or for the candidate to check. Without it: `ok` says met or not. */
export type Reason = { ok: boolean; text: string; level?: "met" | "partial" | "missing" | "check" };
export type MatchJob = {
  title: string; min_education: string | null; min_experience_years: number | null; languages: string[] | null;
  /** The vacancy's text without markup (the start is enough), for the fields of work it names. */
  text?: string | null;
  /** Open only to candidates from the duty-station country, and that country. */
  local_only?: boolean | null; country_code?: string | null;
};
export type Spread = { low: number; mid: number; top: number };

/** Shown in the account and in emails: a score of at least STRONG is a strong match, of at least GOOD a good one. */
export const STRONG = 80;
export const GOOD = 65;
/** Below this the vacancy isn't stored as a match at all. */
export const KEEP = 55;
/** The model's similarity below which a vacancy is never more than a weak match, however it ranks. */
const FLOOR_SIMILARITY = 0.8;

export function matchLabel(score: number): "Strong match" | "Good match" | null {
  return score >= STRONG ? "Strong match" : score >= GOOD ? "Good match" : null;
}

/** The score as 1 to 5 filled steps, shown beside the label instead of a percentage (which would read as a chance of being hired). */
export function matchSteps(score: number): number {
  return score >= 90 ? 5 : score >= STRONG ? 4 : score >= GOOD ? 3 : score >= KEEP ? 2 : 1;
}

/** Dot product: the vectors are normalized, so this is their cosine similarity. */
export function dot(a: ArrayLike<number>, b: ArrayLike<number>, offset = 0): number {
  let s = 0;
  for (let i = 0; i < b.length; i++) s += a[offset + i] * b[i];
  return s;
}

/** The 5th, 50th and 99.5th percentiles of one CV's similarities to every open vacancy. */
export function spreadOf(sims: number[]): Spread {
  const s = [...sims].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))] ?? 0;
  return { low: at(0.05), mid: at(0.5), top: at(0.995) };
}

/** The similarity as a score against the CV's own spread: median 35, top half percent 95. */
export function rankScore(sim: number, sp: Spread): number {
  let score: number;
  if (sim >= sp.mid) score = 35 + 60 * Math.min(1.08, (sim - sp.mid) / Math.max(1e-6, sp.top - sp.mid));
  else score = 35 - 35 * Math.min(1, (sp.mid - sim) / Math.max(1e-6, sp.mid - sp.low));
  if (sim < FLOOR_SIMILARITY) score = Math.min(score, GOOD - 10);
  return score;
}

const STOP = new Set(["and", "for", "the", "with", "of", "in", "on", "to", "a", "an", "at", "or", "senior", "junior", "assistant", "associate", "officer", "national", "international", "consultant", "consultancy", "specialist", "expert", "manager", "head", "lead", "chief", "intern", "internship", "position", "project", "programme", "program", "temporary", "deputy", "team", "staff", "level", "management", "coordinator", "coordination", "support", "services", "service", "general", "office", "field", "regional", "country", "global", "unit", "division", "section", "based", "home", "remote", "roster"]);

/** Rank words at the edges of a title part ("Coordinator", "Senior … Officer"): what is left names the work. */
const RANK = new Set(["senior", "junior", "assistant", "associate", "officer", "national", "international", "consultant", "consultancy", "specialist", "expert", "manager", "head", "lead", "chief", "intern", "internship", "coordinator", "deputy", "director", "adviser", "advisor", "analyst", "officer", "team", "leader", "position", "temporary", "short", "term", "the", "for", "and", "of", "a", "an"]);

/** Parts of a title that name the work in two words or more: "Coordinator – Case Management" gives "case management". */
export function titlePhrases(title: string): string[] {
  const out = new Set<string>();
  for (const seg of title.toLowerCase().replace(/\([^)]*\)/g, " ").split(/\s[-–—]\s|[,/:|;]|\s-\s/)) {
    const words = seg.split(/[^a-zà-ÿ&]+/).filter(Boolean);
    while (words.length && RANK.has(words[0])) words.shift();
    while (words.length && RANK.has(words[words.length - 1])) words.pop();
    if (words.length >= 2 && words.length <= 5) out.add(words.join(" "));
  }
  return [...out];
}

/** Fields of work as vacancies and CVs name them, each with how to find it. */
const FIELDS: [string, RegExp][] = [
  ["case management", /\bcase[- ]management\b/],
  ["child protection", /\bchild[- ]protection\b/],
  ["gender-based violence", /\bgender[- ]based violence\b|\bgbv\b/],
  ["protection from sexual exploitation and abuse", /\bpsea\b|\bsexual exploitation and abuse\b/],
  ["mental health and psychosocial support", /\bmhpss\b|\bpsychosocial\b/],
  ["monitoring and evaluation", /\bmonitoring,? (?:and|&) evaluation\b|\bm ?& ?e\b|\bmeal\b/],
  ["water, sanitation and hygiene", /\bwash\b|\bwater,? sanitation\b/],
  ["nutrition", /\bnutrition\b/],
  ["food security", /\bfood security\b/],
  ["livelihoods", /\blivelihoods?\b/],
  ["cash assistance", /\bcash (?:and voucher|transfers?|assistance|programming|based)\b|\bcva\b/],
  ["supply chain", /\bsupply chain\b/],
  ["logistics", /\blogistics?\b/],
  ["procurement", /\bprocurement\b/],
  ["grants management", /\bgrants? management\b/],
  ["financial management", /\bfinancial management\b|\baccounting\b/],
  ["human resources", /\bhuman resources\b/],
  ["refugee response", /\brefugees?\b/],
  ["migration", /\bmigration\b|\bmigrants?\b/],
  ["public health", /\bpublic health\b/],
  ["epidemiology", /\bepidemiolog/],
  ["education", /\beducation (?:programmes?|programs?|in emergencies|sector)\b|\bschools?\b/],
  ["data analysis", /\bdata analy(?:sis|tics)\b/],
  ["information management", /\binformation management\b/],
  ["GIS", /\bgis\b/],
  ["communications", /\bcommunications? (?:strategy|officer|specialist|campaigns?)\b|\bmedia relations\b/],
  ["advocacy", /\badvocacy\b/],
  ["resource mobilization", /\bresource mobili[sz]ation\b|\bfundrais/],
  ["project management", /\bproject management\b|\bproject cycle\b/],
  ["emergency response", /\bemergency (?:response|preparedness|operations)\b/],
  ["peacebuilding", /\bpeace[- ]?building\b/],
  ["governance", /\bgovernance\b/],
  ["rule of law", /\brule of law\b/],
  ["human rights", /\bhuman rights\b/],
  ["climate change", /\bclimate (?:change|adaptation|finance|resilience)\b/],
  ["energy", /\brenewable energy\b|\benergy (?:access|transition|efficiency)\b/],
  ["agriculture", /\bagricultur/],
  ["audit", /\baudit(?:s|ing|or)?\b/],
  ["investigations", /\binvestigat(?:ion|ions|or|ive)\b/],
  ["compliance", /\bcompliance\b/],
  ["fraud prevention", /\bfraud\b/],
  ["anti-money laundering", /\banti-money laundering\b|\baml\b/],
  ["sanctions", /\bsanctions\b/],
  ["security management", /\bsecurity (?:management|risk|analysis|officer)\b/],
  ["software development", /\bsoftware (?:development|engineering)\b/],
  ["shelter", /\bshelter\b/],
  ["camp management", /\bcamp (?:coordination|management)\b|\bcccm\b/],
  ["disability inclusion", /\bdisability\b/],
  ["community engagement", /\bcommunity engagement\b|\baccountability to affected/],
  ["statistics", /\bstatistic(?:s|al)\b/],
  ["translation", /\btranslat(?:ion|or)\b|\binterpret(?:ation|er)\b/],
];

const count = (re: RegExp, s: string) => (s.match(new RegExp(re.source, "g")) ?? []).length;
const andList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The fields of work this vacancy is about that the CV also names: from the title, or said at least twice in the text. */
export function sharedFields(job: Pick<MatchJob, "title" | "text">, cvLower: string): string[] {
  const title = job.title.toLowerCase();
  const text = (job.text ?? "").toLowerCase().slice(0, 4000);
  const found: string[] = [];
  for (const p of titlePhrases(job.title)) {
    const re = new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[- ]")}\\b`);
    if (re.test(cvLower)) found.push(p);
  }
  for (const [label, re] of FIELDS) {
    // Already said by a phrase found before ("fraud" inside "fraud investigator").
    if (found.includes(label) || found.some((f) => re.test(f))) continue;
    if ((re.test(title) || count(re, text) >= 2) && re.test(cvLower)) found.push(label);
  }
  return found;
}

/** A job on the CV: its line ("Protection Officer, IRC, 2019 – 2022") and the text under it. */
type Entry = { label: string; block: string };
const RANGE_LINE = /((?:19|20)\d{2})\s*(?:-|–|—|to|until)\s*((?:19|20)\d{2}|present|current|now|date|today|ongoing)/i;
const STUDY = /\b(universit|college|school|institute|faculty|academy|bachelor|master|msc|bsc|mba|ph\.?d|degree|diploma|studies|thesis)/i;

export function experienceEntries(cv: string): Entry[] {
  const lines = cv.replace(/\r/g, "").split("\n").map((l) => l.replace(/^[\s•·*\-–]+/, "").replace(/\s+/g, " ").trim());
  const out: Entry[] = [];
  lines.forEach((line, i) => {
    if (!RANGE_LINE.test(line) || STUDY.test(line)) return;
    let label = line.replace(/[,|(–—-]?\s*(?:[A-Za-z]{3,9}\.?\s+|\d{1,2}[/.])?(?:19|20)\d{2}\s*(?:-|–|—|to|until)\s*(?:[A-Za-z]{3,9}\.?\s+|\d{1,2}[/.])?(?:(?:19|20)\d{2}|present|current|now|date|today|ongoing)\)?/i, "").replace(/[\s,|–—-]+$/, "").trim();
    if (label.length < 6) label = (lines.slice(0, i).reverse().find((l) => l && !RANGE_LINE.test(l)) ?? "").trim();
    if (label.length < 6 || STUDY.test(label)) return;
    if (label.length > 80) label = `${label.slice(0, 77).replace(/\s+\S*$/, "")}…`;
    out.push({ label, block: lines.slice(Math.max(0, i - 1), i + 7).join(" ").toLowerCase() });
  });
  return out;
}

/** The job on the CV closest to this vacancy, by the fields of work and title words they share; none if nothing is shared. */
export function closestEntry(entries: Entry[], fields: string[], title: string): Entry | null {
  const words = titleTerms(title);
  let best: Entry | null = null, bestN = 0;
  for (const e of entries) {
    let n = 0;
    for (const f of fields) if (e.block.includes(f.toLowerCase())) n += 2;
    for (const w of words) if (new RegExp(w.length >= 9 ? `\\b${w.slice(0, w.length - 3)}` : `\\b${w}s?\\b`).test(e.block)) n += 1;
    if (n > bestN) { best = e; bestN = n; }
  }
  return bestN >= 2 ? best : null;
}

/** The words of a title that name the work ("fraud", "investigation"), not the rank. */
export function titleTerms(title: string): string[] {
  return [...new Set(title.toLowerCase().split(/[^a-zà-ÿ]+/).filter((w) => w.length > 3 && !STOP.has(w)))];
}

/**
 * Score and reasons of one vacancy for one CV (`cv` is the CV's text). The reasons are ordered for
 * reading: the closest work on the CV and the fields it shares first, then what's missing or
 * worth checking, then the degree, years and languages that fit.
 */
export function scoreMatch(sim: number, sp: Spread, facts: CvFacts, cv: string, job: MatchJob, entries: Entry[] = experienceEntries(cv)): { score: number; reasons: Reason[] } {
  let score = rankScore(sim, sp);
  const cvLower = cv.toLowerCase();
  const lead: Reason[] = [], gaps: Reason[] = [], fits: Reason[] = [];

  // The work itself: fields of work named by both, or else the title's own words.
  const fields = sharedFields(job, cvLower);
  const closest = closestEntry(entries, fields, job.title);
  if (closest) lead.push({ ok: true, text: `Closest experience on your CV: ${closest.label}` });
  if (fields.length) {
    lead.push({ ok: true, text: `Your CV mentions ${andList(fields.slice(0, 3))}` });
    score += Math.min(8, fields.length * 4);
  } else {
    // A long word by its stem ("investigation" also matches "investigating"), a short one whole ("policy" isn't "police").
    const terms = titleTerms(job.title).filter((w) => w.length >= 5 && new RegExp(w.length >= 9 ? `\\b${w.slice(0, w.length - 3)}` : `\\b${w}s?\\b`, "i").test(cvLower));
    if (terms.length) {
      lead.push({ ok: true, text: `Your CV mentions ${andList(terms.slice(0, 3))}` });
      score += Math.min(8, terms.length * 4);
    }
  }

  const missing = (job.languages ?? []).filter((l) => l !== "English" && !facts.languages.includes(l));
  const have = (job.languages ?? []).filter((l) => l !== "English" && facts.languages.includes(l));
  if (missing.length) {
    gaps.push({ ok: false, text: `Asks for ${andList(missing)}, which your CV doesn't mention` });
    score -= Math.min(30, 20 * missing.length);
  }

  if (job.local_only) {
    const country = countryByCode(job.country_code)?.name;
    gaps.push({ ok: false, text: country ? `Open only to candidates from ${country}: check you're eligible` : "Open only to local candidates: check you're eligible" });
  }

  const asked = job.min_education ? JOB_DEGREE[job.min_education] : undefined;
  if (asked && asked !== "secondary") {
    if (facts.degree && DEGREE_RANK[facts.degree] >= DEGREE_RANK[asked]) fits.push({ ok: true, text: `Your ${DEGREE_NAME[facts.degree]} meets the ${DEGREE_NAME[asked]} asked for` });
    else if (facts.degree) { gaps.push({ ok: false, text: `Asks for a ${DEGREE_NAME[asked]}; your CV shows a ${DEGREE_NAME[facts.degree]}` }); score -= 15; }
    else gaps.push({ ok: false, text: `Asks for a ${DEGREE_NAME[asked]}, which your CV doesn't clearly show` });
  }

  const years = job.min_experience_years;
  if (years && years > 0 && facts.years !== null) {
    if (facts.years >= years * 2.5 && facts.years - years >= 7) {
      // Far more experience than asked: likely a more junior post than this person wants.
      gaps.push({ ok: false, text: `Asks for ${years} years of experience; with about ${facts.years}, it may be below your level` });
      score -= 5;
    } else if (facts.years >= years) fits.push({ ok: true, text: `Asks for ${years} years of experience; your CV shows about ${facts.years}` });
    else {
      gaps.push({ ok: false, text: `Asks for ${years} years of experience; your CV shows about ${facts.years}` });
      score -= years - facts.years >= 3 ? 15 : 5;
    }
  }

  if (have.length) fits.push({ ok: true, text: `${andList(have)} ${have.length === 1 ? "is" : "are"} on your CV` });

  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons: [...lead, ...gaps, ...fits] };
}

/** The CV in parts of about 1,200 characters (the model reads about 400 words at a time), at most 6. */
export function cvParts(text: string, size = 1200, max = 6): string[] {
  const paras = text.replace(/\r/g, "").split(/\n\s*\n|\n(?=[A-Z][A-Z ]{3,}\n)/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  const parts: string[] = [];
  let cur = "";
  for (const p of paras) {
    if (cur && cur.length + p.length > size) { parts.push(cur); cur = ""; }
    cur = cur ? `${cur} ${p}` : p;
    while (cur.length > size * 1.5) { parts.push(cur.slice(0, size)); cur = cur.slice(size); }
  }
  if (cur) parts.push(cur);
  return parts.slice(0, max);
}

/** What the model reads of a vacancy: title, employer, field, grade and the start of its text. */
export function jobPassage(j: { title: string; org: string | null; category: string | null; grade: string | null; text: string | null }): string {
  const head = [j.title, j.org, j.category, j.grade].filter(Boolean).join(". ");
  const body = (j.text ?? "").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim().slice(0, 1500);
  return `${head}. ${body}`.trim();
}
