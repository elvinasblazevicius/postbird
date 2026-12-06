/**
 * Facts read from a CV's text, by rules (no model, nothing leaves the server): the highest degree,
 * the years of work experience and the languages. They explain each match ("Your Master's meets
 * the degree asked for", "Asks for Arabic, which your CV doesn't mention") and adjust its score.
 * Pure, so it is unit-tested.
 */
import { LANGUAGES } from "@/config/regions";

export type Degree = "secondary" | "bachelor" | "master" | "phd";
export type CvFacts = { degree: Degree | null; years: number | null; languages: string[] };

export const DEGREE_RANK: Record<Degree, number> = { secondary: 1, bachelor: 2, master: 3, phd: 4 };
/** jobs.min_education values (src/lib/feeds/education.ts) to the same levels. */
export const JOB_DEGREE: Record<string, Degree> = { Secondary: "secondary", "Bachelor's": "bachelor", "Master's": "master", PhD: "phd" };
export const DEGREE_NAME: Record<Degree, string> = { secondary: "secondary school", bachelor: "Bachelor's", master: "Master's", phd: "PhD" };

const DEGREES: [Degree, RegExp][] = [
  ["phd", /\b(ph\.?\s?d|d\.?phil|doctorate|doctoral degree|doctor of philosophy|doctorat|doctorado)\b/i],
  ["master", /\b(master'?s?|masters|msc|m\.sc|m\.a\.|mba|mph|mpa|mpp|llm|ll\.m|mphil|m\.phil|meng|maîtrise|maitrise|máster|maestría|maestria)\b|\bma (in|of)\b/i],
  ["bachelor", /\b(bachelor'?s?|bsc|b\.sc|b\.a\.|llb|ll\.b|beng|licenciatura|licenciado|undergraduate degree)\b|\blicence (en|in|de|of)\b|\bba (in|of)\b|\bba \(hons/i],
  ["secondary", /\b(high school|secondary school|baccalaur[ée]at|a-levels?|diploma of secondary)\b/i],
];

/** Lines about studies, whose years are left out of the experience count. */
const STUDY_LINE = /\b(universit|college|school|institute of|faculty|academy|bachelor|master|msc|bsc|mba|ph\.?d|degree|diploma|studies|student|thesis|graduat)\w*/i;

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const OPEN_END = "(?:present|current|now|date|today|ongoing)";
// "2015 – 2020", "Mar 2018 - present", "06/2019 – 11/2021", "2017 to date".
const RANGE = new RegExp(`(?:${MONTH}\\s+|\\d{1,2}[/.])?((?:19|20)\\d{2})\\s*(?:-|–|—|to|until)\\s*(?:(?:${MONTH}\\s+|\\d{1,2}[/.])?((?:19|20)\\d{2})|(${OPEN_END}))`, "gi");
const STATED_YEARS = /\b(\d{1,2})\+?\s*(?:years|yrs)\b[^.\n]{0,40}?\bexperience\b|\bexperience\b[^.\n]{0,25}?\b(\d{1,2})\+?\s*(?:years|yrs)\b/gi;

/** Native or other names of some languages, written on CVs. */
const LANGUAGE_ALIASES: Record<string, RegExp> = {
  French: /\b(fran[cç]ais|francés|frances)\b/i,
  Spanish: /\b(español|espanol|castellano|spanisch)\b/i,
  Arabic: /\b(arabe|árabe|عربي|العربية)\b/i,
  Portuguese: /\b(português|portugues)\b/i,
  Russian: /\b(русский|russe|ruso)\b/i,
  Chinese: /\b(mandarin|cantonese|中文|普通话)\b/i,
  German: /\b(deutsch|allemand|alemán)\b/i,
  Persian: /\b(farsi)\b/i,
  Swahili: /\b(kiswahili)\b/i,
};

export function cvFacts(text: string, nowYear = new Date().getUTCFullYear()): CvFacts {
  let degree: Degree | null = null;
  for (const [d, re] of DEGREES) if (re.test(text)) { degree = d; break; }

  // Years: a stated "N years of experience" wins; otherwise the years covered by the date ranges
  // on lines that aren't about studies (overlapping jobs counted once).
  let stated = 0;
  for (const m of text.matchAll(STATED_YEARS)) stated = Math.max(stated, Number(m[1] ?? m[2]));
  const covered = new Set<number>();
  for (const line of text.split(/\n/)) {
    if (STUDY_LINE.test(line)) continue;
    for (const m of line.matchAll(RANGE)) {
      const from = Number(m[1]);
      const to = m[3] ? nowYear : Number(m[2]);
      if (from < 1970 || to > nowYear || to < from || to - from > 45) continue;
      // A range covers the years after its start: 2015–2020 is 5 years.
      for (let y = from; y < Math.max(to, from + 1); y++) covered.add(y);
    }
  }
  const years = stated > 0 && stated <= 50 ? stated : covered.size ? covered.size : null;

  const languages = LANGUAGES.filter((l) => new RegExp(`\\b${l}\\b`, "i").test(text) || LANGUAGE_ALIASES[l]?.test(text));
  return { degree, years, languages: [...languages] };
}

/** "Master's, about 8 years of experience, French and Spanish": what the account page shows we read. */
export function describeFacts(f: CvFacts): string {
  const parts: string[] = [];
  if (f.degree) parts.push(f.degree === "secondary" ? "Secondary school" : `${DEGREE_NAME[f.degree]} degree`);
  if (f.years) parts.push(`about ${f.years} ${f.years === 1 ? "year" : "years"} of experience`);
  if (f.languages.length) parts.push(`languages besides English: ${f.languages.join(", ")}`);
  return parts.join("; ");
}
