import { describe, expect, it } from "vitest";
import { checkReview, checkScreen, firstJson, jobBlock, requirementsFirst } from "@/lib/matching/ai";
import { nameLine, redactCv } from "@/lib/matching/redact";

const CV = `Jane Ann Doe
Kaunas, Lithuania | jane.doe@mail.com | +370 612 34567 | linkedin.com/in/janedoe
Date of birth: 3 May 1990
Nationality: Lithuanian
Address: Laisvės al. 10, Kaunas
EXPERIENCE
Fraud Analyst, Revolut, 2019 – 2023
01/2015 - 06/2018 Investigator
Call 0612 345 678. Ms Doe led 12 investigations in 2021.`;

describe("CV redaction", () => {
  it("removes the name, contact and identity details, and keeps the work, dates and nationality", () => {
    const r = redactCv(CV);
    for (const gone of ["Jane", "Doe", "jane.doe", "34567", "linkedin", "1990", "Laisvės", "345 678"]) expect(r).not.toContain(gone);
    for (const kept of ["Nationality: Lithuanian", "Fraud Analyst, Revolut, 2019 – 2023", "01/2015 - 06/2018 Investigator", "12 investigations in 2021"]) expect(r).toContain(kept);
  });

  it("removes labelled health and personal lines, a 'Name:' line anywhere and a date of birth inside a line; keeps work lines", () => {
    const r = redactCv(`Programme officer with 8 years in health programmes
Personal: female, 39 years old, married
Health: type 1 diabetes
Name: Li Wei
Skype: li.wei.88
Mobile: 555 1234
Tel 0612 2019 45
Medical officer, WHO, 2018 – 2022
She was born on 3 May 1987 in Harbin and studied economics.`);
    for (const gone of ["female", "diabetes", "Li Wei", "li.wei.88", "3 May 1987", "555 1234", "2019 45"]) expect(r).not.toContain(gone);
    // A job title that starts with "Medical", or "health" inside a sentence, is kept.
    expect(r).toContain("Programme officer with 8 years in health programmes");
    expect(r).toContain("Medical officer, WHO, 2018 – 2022");
  });

  it("takes the first line for a name only when it looks like one", () => {
    expect(nameLine("Name: Ahmed El-Sayed\nmore")).toBe("Ahmed El-Sayed");
    expect(nameLine("CURRICULUM VITAE\nJane Doe")).toBe("Jane Doe");
    expect(nameLine("Senior Fraud Analyst\nJane Doe")).toBeNull();
    expect(nameLine("Senior fraud analyst with 8 years\n")).toBeNull();
  });
});

describe("AI matching answers", () => {
  it("reads JSON from a fenced answer", () => {
    expect(firstJson('```json\n{"score": 82, "reasons": []}\n```')).toEqual({ score: 82, reasons: [] });
    expect(firstJson("no json")).toBeNull();
  });

  it("keeps screen fits only for the vacancies asked about, in range", () => {
    const m = checkScreen({ fits: [{ id: 1, fit: 77 }, { id: 2, fit: 140 }, { id: 9, fit: 50 }, { id: "3", fit: 61.6 }] }, [1, 2, 3]);
    expect([...m]).toEqual([[1, 77], [3, 62]]);
  });

  it("keeps a review's well-formed reasons, with their level", () => {
    const r = checkReview({ score: 84, reasons: [
      { status: "met", text: "Asks for 5 years in fraud investigation: you have about 8, at Revolut and the police" },
      { status: "partial", text: "Asks for fluent French: your CV shows intermediate French" },
      { status: "maybe", text: "Unknown status is dropped" },
      { status: "check", text: "ok" },
      { status: "missing", text: "Asks for a law degree: your CV shows a Master's in criminology" },
    ] });
    expect(r?.score).toBe(84);
    expect(r?.reasons.map((x) => [x.ok, x.level])).toEqual([[true, "met"], [false, "partial"], [false, "missing"]]);
    expect(checkReview({ score: 101, reasons: [{ status: "met", text: "Fine reason here" }] })).toBeNull();
    expect(checkReview({ score: 70, reasons: [] })).toBeNull();
  });

  it("gives the model the requirements when a vacancy's text is long", () => {
    const text = `About the role. ${"Context. ".repeat(400)}\nRequired qualifications\nAdvanced degree in law. 7 years of experience.`;
    const cut = requirementsFirst(text, 2500);
    expect(cut.length).toBeLessThanOrEqual(2510);
    expect(cut).toContain("About the role");
    expect(cut).toContain("Advanced degree in law. 7 years of experience.");
    const block = jobBlock({ id: 7, title: "Legal Officer", org: "UNHCR", place: "Nairobi, Kenya", grade: "NO-B", nationalsOnly: true, deadline: null, text }, 2500);
    expect(block).toContain("Vacancy id: 7");
    expect(block).toContain("Open only to nationals of the duty-station country.");
  });
});
