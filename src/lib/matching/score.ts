/**
 * How well a vacancy fits a CV, from 0 to 100, with the reasons shown next to it. Pure, so it is
 * unit-tested; the vectors come from the matching job (run.ts).
 *
 * The model's similarity alone is a poor score: between any CV and any vacancy in this field it
 * lies in a narrow band (about 0.78 to 0.90), so it is ranked against all open vacancies for the
 * same CV (the median vacancy scores 35, the top half percent 95), then adjusted for what the
 * vacancy states and the CV shows: the degree, the years of experience and the languages.
 */
import { DEGREE_NAME, DEGREE_RANK, JOB_DEGREE, type CvFacts } from "./facts";

export type Reason = { ok: boolean; text: string };
export type MatchJob = { title: string; min_education: string | null; min_experience_years: number | null; languages: string[] | null };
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

/** The words of a title that name the work ("fraud", "investigation"), not the rank. */
export function titleTerms(title: string): string[] {
  return [...new Set(title.toLowerCase().split(/[^a-zà-ÿ]+/).filter((w) => w.length > 3 && !STOP.has(w)))];
}

/** Score and reasons of one vacancy for one CV. `cvLower` is the CV's text in lower case. */
export function scoreMatch(sim: number, sp: Spread, facts: CvFacts, cvLower: string, job: MatchJob): { score: number; reasons: Reason[] } {
  let score = rankScore(sim, sp);
  const reasons: Reason[] = [];

  // A long word by its stem ("investigation" also matches "investigating"), a short one whole ("policy" isn't "police").
  const terms = titleTerms(job.title).filter((w) => new RegExp(w.length >= 9 ? `\\b${w.slice(0, w.length - 3)}` : `\\b${w}s?\\b`, "i").test(cvLower));
  if (terms.length) {
    reasons.push({ ok: true, text: `Your CV mentions ${terms.slice(0, 3).join(", ")}` });
    score += Math.min(8, terms.length * 4);
  }

  const asked = job.min_education ? JOB_DEGREE[job.min_education] : undefined;
  if (asked && asked !== "secondary") {
    if (facts.degree && DEGREE_RANK[facts.degree] >= DEGREE_RANK[asked]) reasons.push({ ok: true, text: `Your ${DEGREE_NAME[facts.degree]} meets the ${DEGREE_NAME[asked]} asked for` });
    else if (facts.degree) { reasons.push({ ok: false, text: `Asks for a ${DEGREE_NAME[asked]}; your CV shows a ${DEGREE_NAME[facts.degree]}` }); score -= 15; }
    else reasons.push({ ok: false, text: `Asks for a ${DEGREE_NAME[asked]}, which your CV doesn't clearly show` });
  }

  const years = job.min_experience_years;
  if (years && years > 0) {
    if (facts.years !== null && facts.years >= years) reasons.push({ ok: true, text: `Asks for ${years} years of experience; your CV shows about ${facts.years}` });
    else if (facts.years !== null) {
      reasons.push({ ok: false, text: `Asks for ${years} years of experience; your CV shows about ${facts.years}` });
      score -= years - facts.years >= 3 ? 15 : 5;
    }
  }

  const missing = (job.languages ?? []).filter((l) => l !== "English" && !facts.languages.includes(l));
  const have = (job.languages ?? []).filter((l) => l !== "English" && facts.languages.includes(l));
  if (have.length) reasons.push({ ok: true, text: `${have.join(" and ")} ${have.length === 1 ? "is" : "are"} on your CV` });
  if (missing.length) {
    reasons.push({ ok: false, text: `Asks for ${missing.join(" and ")}, which your CV doesn't mention` });
    score -= Math.min(30, 20 * missing.length);
  }

  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons };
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
