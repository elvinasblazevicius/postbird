import { describe, expect, it } from "vitest";
import { cleanCvText } from "@/lib/matching/cv";
import { cvFacts, describeFacts } from "@/lib/matching/facts";
import { matchLabel, matchSteps } from "@/lib/matching/score";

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
  it("labels the AI's score and shows its strength as five steps", () => {
    expect([92, 81, 70, 58].map(matchLabel)).toEqual(["Strong match", "Strong match", "Good match", null]);
    expect([95, 85, 70, 58, 30].map(matchSteps)).toEqual([5, 4, 3, 2, 1]);
  });
});
