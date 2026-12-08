import { describe, expect, it } from "vitest";
import { cleanCvText } from "@/lib/matching/cv";
import { cvFacts, describeFacts } from "@/lib/matching/facts";
import { closestEntry, cvParts, experienceEntries, jobPassage, matchLabel, matchSteps, rankScore, scoreMatch, sharedFields, spreadOf, titlePhrases, titleTerms } from "@/lib/matching/score";

const CV = `JANE DOE
Fraud investigator.

EXPERIENCE
Senior Fraud Investigator, Bank, Mar 2020 – present
Intelligence Analyst, National Police, 2017 – 2020

EDUCATION
MSc Criminology, University of Leicester, 2015 – 2016
BA Law, University of Vilnius, 2011 – 2015

LANGUAGES
English, Français (B2), Lithuanian`;

describe("CV facts", () => {
  it("reads the highest degree, the years of work (not of study) and the languages", () => {
    const f = cvFacts(CV, 2026);
    expect(f.degree).toBe("master");
    // 2017–2026, studies left out.
    expect(f.years).toBe(9);
    expect(f.languages).toEqual(["French", "Lithuanian"]);
    expect(describeFacts(f)).toBe("Master's degree; about 9 years of experience; languages besides English: French, Lithuanian");
  });

  it("prefers a stated number of years, and finds a PhD", () => {
    expect(cvFacts("PhD in Economics. Over 12 years of professional experience in public finance.", 2026)).toMatchObject({ degree: "phd", years: 12 });
    expect(cvFacts("Experience: 7+ years in logistics", 2026).years).toBe(7);
  });

  it("knows nothing it can't read", () => {
    // A driving licence is not a French "licence" (a Bachelor's).
    expect(cvFacts("Driver. Clean driving licence.", 2026)).toEqual({ degree: null, years: null, languages: [] });
    expect(cvFacts("Licence en droit, Université de Dakar", 2026).degree).toBe("bachelor");
  });

  it("cleans extracted text", () => {
    expect(cleanCvText("a\u0000b\r\n\r\n\r\n\r\nc   d ")).toBe("a b\n\nc d");
  });
});

describe("Match score", () => {
  const spread = spreadOf(Array.from({ length: 201 }, (_, i) => 0.78 + i * 0.0005)); // 0.78 … 0.88
  const facts = cvFacts(CV, 2026);

  it("ranks the similarity against the CV's own spread", () => {
    expect(rankScore(spread.mid, spread)).toBe(35);
    expect(Math.round(rankScore(spread.top, spread))).toBe(95);
    expect(rankScore(spread.low, spread)).toBe(0);
  });

  it("explains what fits and lowers the score for what's missing", () => {
    const good = scoreMatch(0.87, spread, facts, CV, { title: "Fraud Investigator (P-3)", min_education: "Master's", min_experience_years: 5, languages: ["French"] });
    expect(good.reasons).toEqual([
      { ok: true, text: "Closest experience on your CV: Senior Fraud Investigator, Bank" },
      { ok: true, text: "Your CV mentions fraud investigator" },
      { ok: true, text: "Your Master's meets the Master's asked for" },
      { ok: true, text: "Asks for 5 years of experience; your CV shows about 9" },
      { ok: true, text: "French is on your CV" },
    ]);
    expect(matchLabel(good.score)).toBe("Strong match");
    const short = scoreMatch(0.87, spread, facts, CV, { title: "Fraud Investigator (P-5)", min_education: "PhD", min_experience_years: 15, languages: ["Arabic"] });
    expect(short.reasons.filter((r) => !r.ok).map((r) => r.text)).toEqual([
      "Asks for Arabic, which your CV doesn't mention",
      "Asks for a PhD; your CV shows a Master's",
      "Asks for 15 years of experience; your CV shows about 9",
    ]);
    expect(short.score).toBeLessThan(good.score - 40);
  });

  it("never calls a vacancy far from the CV a good match", () => {
    expect(matchLabel(scoreMatch(0.79, { low: 0.7, mid: 0.72, top: 0.79 }, facts, CV, { title: "Nurse", min_education: null, min_experience_years: null, languages: null }).score)).toBeNull();
  });

  it("uses the words that name the work, whole when short", () => {
    expect(titleTerms("Senior Policy Officer, Climate Finance (P-4)")).toEqual(["policy", "climate", "finance"]);
    expect(scoreMatch(0.8, spread, facts, "worked with the police", { title: "Policy Officer", min_education: null, min_experience_years: null, languages: null }).reasons).toEqual([]);
  });

  it("names the field of work, not a lone word, and the closest job on the CV", () => {
    const cv = `EXPERIENCE
Child Protection Officer, International Rescue Committee, 2019 – 2022
Led case management for 400 refugee children; child protection case management training.
Protection Assistant, UNHCR, 2015 – 2019

EDUCATION
MA Social Work, University of Dhaka, 2012 – 2014`;
    const job = { title: "Coordinator – Case Management", min_education: "Master's", min_experience_years: 3, languages: ["Bengali"],
      text: "Save the Children is looking for a coordinator for case management and child protection. Child protection case management in Cox's Bazar.",
      local_only: true, country_code: "BD" };
    expect(titlePhrases(job.title)).toEqual(["case management"]);
    expect(sharedFields(job, cv.toLowerCase())).toEqual(["case management", "child protection"]);
    const m = scoreMatch(0.86, spread, { degree: "master", years: 11, languages: [] }, cv, job);
    expect(m.reasons.map((r) => r.text)).toEqual([
      "Closest experience on your CV: Child Protection Officer, International Rescue Committee",
      "Your CV mentions case management and child protection",
      "Asks for Bengali, which your CV doesn't mention",
      "Open only to candidates from Bangladesh: check you're eligible",
      "Asks for 3 years of experience; with about 11, it may be below your level",
      "Your Master's meets the Master's asked for",
    ]);
  });

  it("finds the jobs on a CV, not the studies", () => {
    expect(experienceEntries(CV).map((e) => e.label)).toEqual(["Senior Fraud Investigator, Bank", "Intelligence Analyst, National Police"]);
    expect(closestEntry(experienceEntries(CV), [], "Nurse")).toBeNull();
  });

  it("shows strength as five steps", () => {
    expect([95, 85, 70, 58, 30].map(matchSteps)).toEqual([5, 4, 3, 2, 1]);
  });
});

describe("What the model reads", () => {
  it("splits a CV into parts and builds a vacancy's passage", () => {
    const parts = cvParts(`${"a ".repeat(500)}\n\n${"b ".repeat(500)}\n\n${"c ".repeat(500)}`);
    expect(parts.length).toBe(3);
    expect(parts.every((p) => p.length <= 1800)).toBe(true);
    expect(jobPassage({ title: "Data Analyst", org: "UNICEF", category: "Data", grade: "P-3", text: "<p>Build&nbsp;dashboards</p>" })).toBe("Data Analyst. UNICEF. Data. P-3. Build dashboards");
  });
});
