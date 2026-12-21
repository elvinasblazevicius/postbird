/** Search fixes (audit round 3) that need no database: the Where picker's order, addresses with capitals, spelling help. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { matchRank, nearSpelling, type ComboOption } from "@/components/multi-combobox";
import { commonSpelling, editDistance, wordTrigrams } from "@/lib/jobs";
import { gradeFromWord, gradeTitlePattern, interpretQuery, regionParts } from "@/lib/search-intent";
import { config as proxyConfig, lowerCasePath, proxy } from "@/proxy";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/jobs" }));
const { FilterForm } = await import("@/components/search-forms");

describe("the Where picker's order", () => {
  const france: ComboOption = { value: "france", name: "France", keys: [], via: [{ name: "Paris" }] };
  const germany: ComboOption = { value: "germany", name: "Germany", keys: [], via: [{ name: "Frankfurt" }, { name: "Bonn" }] };
  const usa: ComboOption = { value: "united-states", name: "United States", keys: ["USA", "US"], via: [{ name: "New York" }] };
  const kenya: ComboOption = { value: "kenya", name: "Kenya", keys: [], via: [{ name: "Nairobi", href: "/locations/nairobi" }] };

  it("puts a country whose name starts with the text before one with a city that does", () => {
    expect(matchRank(france, "fra")).toBeLessThan(matchRank(germany, "fra"));
    expect(matchRank(germany, "fra")).toBe(3);
    // An acronym still comes first ("us": United States).
    expect(matchRank(usa, "us")).toBe(0);
  });

  it("finds a country from a near spelling, but only when nothing matches as typed", () => {
    expect(nearSpelling(kenya, "kenia")).toBe(true);
    expect(matchRank(kenya, "kenia")).toBe(5);
    expect(nearSpelling(kenya, "ken")).toBe(false);
    expect(nearSpelling(france, "kenia")).toBe(false);
  });

  it("offers the region for a part of it typed by name", () => {
    expect(regionParts("africa")).toEqual(expect.arrayContaining(["East Africa", "West Africa", "Sub-Saharan Africa"]));
    expect(regionParts("africa")).not.toContain("Africa");
  });
});

describe("addresses with capitals", () => {
  it("are sent to the lower-case address, keeping the query", () => {
    expect(lowerCasePath("/Pricing")).toBe("/pricing");
    expect(lowerCasePath("/JOBS")).toBe("/jobs");
    expect(lowerCasePath("/jobs/finance-officer-12")).toBeNull();
    // Percent-encoding's capitals don't count; static files and the API are left alone.
    expect(lowerCasePath("/jobs/caf%C3%A9")).toBeNull();
    expect(lowerCasePath("/_next/static/chunks/A1b.js")).toBeNull();
    expect(lowerCasePath("/api/org-logo/X")).toBeNull();
    const res = proxy(new NextRequest("https://x.test/JOBS?q=Data&Grade=P-3"));
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://x.test/jobs?q=Data&Grade=P-3");
  });

  it("are the only ordinary pages the proxy runs for", () => {
    const re = new RegExp(`^${proxyConfig.matcher[5].replace(/\//g, "\\/")}$`);
    for (const p of ["/Pricing", "/JOBS", "/jobs/Finance-1", "/locations/Kenya"]) expect(re.test(p), p).toBe(true);
    for (const p of ["/pricing", "/jobs", "/", "/_next/static/chunks/A.js", "/api/org-logo/UN"]) expect(re.test(p), p).toBe(false);
  });
});

describe("spelling help", () => {
  it("counts edits, a swap of two letters as one", () => {
    expect(editDistance("progamme", "programme")).toBe(1);
    expect(editDistance("kenia", "kenya")).toBe(1);
    expect(editDistance("form", "from")).toBe(1);
    expect(editDistance("abc", "abc")).toBe(0);
  });

  it("offers a common word for a rare spelling, never another form of the same word", () => {
    const titles = new Map([["progamme", 2], ["programme", 40], ["economist", 2], ["economic", 30], ["advisory", 30], ["advisor", 1]]);
    const vocab = [...titles.keys()].map((word) => ({ word, grams: wordTrigrams(word) }));
    expect(commonSpelling("progamme", titles, vocab)).toBe("programme");
    expect(commonSpelling("economist", titles, vocab)).toBeNull();
    expect(commonSpelling("advisor", titles, vocab)).toBeNull();
    // A common word is never "corrected".
    expect(commonSpelling("programme", titles, vocab)).toBeNull();
  });
});

describe("EU grades and contract types as search words", () => {
  it("reads FG, AD and AST grades, in one word or two", () => {
    expect(gradeFromWord("fg4")).toBe("FG-IV");
    expect(gradeFromWord("FG-II")).toBe("FG-II");
    expect(gradeFromWord("fg")).toBe("FG");
    expect(gradeFromWord("ad7")).toBe("AD-7");
    expect(gradeFromWord("ad4")).toBeNull();
    expect(gradeFromWord("ast11")).toBe("AST-11");
    expect(interpretQuery("legal officer fg iv")).toMatchObject({ grade: "FG-IV", text: "legal officer" });
    expect(interpretQuery("AD 7 economist")).toMatchObject({ grade: "AD-7", text: "economist" });
    expect(gradeTitlePattern("FG-IV")).toBe("\\mfg[- ]?iv\\M");
  });

  it("reads contract agent and temporary agent as the contract type", () => {
    expect(interpretQuery("contract agent")).toMatchObject({ type: "Contract agent", text: null });
    expect(interpretQuery("temporary agents finance")).toMatchObject({ type: "Temporary agent", text: "finance" });
  });

  it("reads the M&E name written out as M&E", () => {
    for (const q of ["monitoring and evaluation", "Monitoring & Evaluation officer", "monitoring evaluation"]) expect(interpretQuery(q).text?.startsWith("m&e"), q).toBe(true);
  });
});

describe("the filter form's experience list", () => {
  it("says it leaves out vacancies that don't state the years", () => {
    const facets = { orgs: [], countries: [], regions: [], categories: [], grades: [], exps: [{ value: "3-5", name: "3–5 years", count: 4 }] };
    const html = renderToStaticMarkup(createElement(FilterForm, { filters: {}, facets }));
    expect(html).toContain("Leaves out vacancies that don&#x27;t state the years.");
  });
});
