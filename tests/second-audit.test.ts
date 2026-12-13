/**
 * The second pair of independent audits of the vacancy-import fixes: one group of tests per finding,
 * built from the auditors' failing inputs (the database parts are in tests/integration/second-audit.test.ts).
 * Pages here are synthetic layouts, not anyone's text.
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { closingAfterPublished, extractDeadline, latestDayOf } from "@/lib/feeds/dates";
import { certainPlace, detectGrade, normalizeItem, placeFromTitle, placeFromWorkdayUrl } from "@/lib/feeds/extract";
import { factsFromPage } from "@/lib/feeds/vacancy-page";
import { isVacancyLink } from "@/lib/feeds/employer-link";
import { DUTY_STATIONS } from "@/config/cities";
import { forgetRefusals, isRefusedUrl, noteRefusal, notBeforeOf, perWebsite, refusalKey, _timing } from "@/lib/feeds/enrich";
import type { RawItem } from "@/lib/feeds/parse";

const item = (title: string, link: string, body = "", extra: Partial<RawItem> = {}): RawItem =>
  ({ guid: null, title, links: [link], summaryHtml: null, contentHtml: body, published: null, updated: null, author: null, categories: [], sourceTitle: null, sourceUrl: null, ...extra });
const feed = { id: 1, name: "test", defaultOrganization: null, contentPolicy: "full" as const };

function at(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
  onTestFinished(() => { vi.useRealTimers(); });
}

describe("high 1: a refusal is kept per website, or per employer on a shared recruitment service", () => {
  afterEach(() => forgetRefusals());
  it("shared hosts are keyed by host and employer; robots.txt by host", () => {
    expect(refusalKey("https://api.smartrecruiters.com/v1/companies/OECD/postings/744000159633919")).toBe("api.smartrecruiters.com/oecd");
    expect(refusalKey("https://jobs.smartrecruiters.com/OECD/744000159633919-auditeur-interne")).toBe("jobs.smartrecruiters.com/oecd");
    expect(refusalKey("https://wd3.myworkdaysite.com/recruiting/wfp/job_openings/job/Rome-Italy/Officer_JR1")).toBe("wd3.myworkdaysite.com/wfp");
    expect(refusalKey("https://wd3.myworkdaysite.com/wday/cxs/wfp/job_openings/job/Rome-Italy/Officer_JR1")).toBe("wd3.myworkdaysite.com/wfp");
    expect(refusalKey("https://career5.successfactors.eu/career?company=ACMEORG&career_job_req_id=123")).toBe("career5.successfactors.eu/acmeorg");
    expect(refusalKey("https://unhcr.wd3.myworkdayjobs.com/External/job/Geneva/Officer_JR1")).toBe("unhcr.wd3.myworkdayjobs.com");
    expect(refusalKey("https://api.smartrecruiters.com/robots.txt")).toBe("api.smartrecruiters.com");
  });
  it("one employer's 403 on a shared host does not stop the others; a refused robots.txt stops the whole host", async () => {
    await noteRefusal("https://api.smartrecruiters.com/v1/companies/OECD/postings/1", "HTTP 403", null);
    expect(isRefusedUrl("https://api.smartrecruiters.com/v1/companies/OECD/postings/2")).toBe(true);
    expect(isRefusedUrl("https://api.smartrecruiters.com/v1/companies/OtherOrg/postings/3")).toBe(false);
    await noteRefusal("https://wd3.myworkdaysite.com/robots.txt", "HTTP 429", "86400");
    expect(isRefusedUrl("https://wd3.myworkdaysite.com/recruiting/anyone/site/job/X/Y_1")).toBe(true);
  });
  it("a refusing website is left alone at least 6 hours, longer when Retry-After says so", () => {
    const now = Date.parse("2026-12-14T00:00:00Z");
    expect(notBeforeOf(null, now).toISOString()).toBe("2026-12-14T06:00:00.000Z");
    expect(notBeforeOf("60", now).toISOString()).toBe("2026-12-14T06:00:00.000Z");
    expect(notBeforeOf("86400", now).toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(notBeforeOf("Tue, 15 Dec 2026 12:00:00 GMT", now).toISOString()).toBe("2026-12-15T12:00:00.000Z");
  });
  it("listings set aside as refused do not count towards the run's limit; the next ones take their place", async () => {
    const saved = _timing.perHostDelayMs;
    _timing.perHostDelayMs = 0;
    onTestFinished(() => { _timing.perHostDelayMs = saved; });
    const refusedNow = new Set<string>(["bad.example.org"]);
    const items = [
      ...Array.from({ length: 5 }, (_, i) => ({ id: i, host: "bad.example.org" })),
      ...Array.from({ length: 4 }, (_, i) => ({ id: 10 + i, host: "late.example.org" })),
      ...Array.from({ length: 4 }, (_, i) => ({ id: 20 + i, host: `ok${i}.example.org` })),
    ];
    const done: number[] = [];
    const skipped: number[] = [];
    const out = await perWebsite({
      items, limit: 6, concurrency: 2, group: (t) => t.host, refusedNow: (t) => refusedNow.has(t.host),
      stop: () => false, skip: async (ts) => { skipped.push(...ts.map((t) => t.id)); },
      // The first listing of late.example.org is refused by the website itself: its other listings are set aside too.
      work: async (t) => { done.push(t.id); if (t.id === 10) refusedNow.add("late.example.org"); },
    });
    expect(skipped.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 11, 12, 13]);
    expect(done.sort((a, b) => a - b)).toEqual([10, 20, 21, 22, 23]);
    expect(out).toEqual({ done: 5, skipped: 8 });
  });
});

describe("high 2: a closing date before the feed's date keeps the listing closed", () => {
  it("a new item found after its closing date is imported closed, not open without a date", () => {
    at("2026-12-14T03:00:00Z");
    const j = normalizeItem(item("Finance Officer", "https://jobs.example.org/job/7001", "<p>Closing date: 10 December 2026</p>", { published: "2026-12-14T02:00:00Z" }), feed);
    expect(j.deadline).toBe("2026-12-10");
  });
});

describe("high 3: a posting date never becomes the closing date", () => {
  const today = "13 December 2026", later = "2 January 2027";
  const layouts: Record<string, string> = {
    "Posted on | Application deadline (table)": `<table><tr><th>Posted on</th><th>Application deadline</th></tr><tr><td>${today}</td><td>${later}</td></tr></table>`,
    "Posted on | Application deadline (pipes)": `<p>Posted on | Application deadline</p><p>${today} | ${later}</p>`,
    "Posted on | Application deadline (spans)": `<div><span>Posted on</span><span>Application deadline</span></div><div><span>${today}</span><span>${later}</span></div>`,
    "Date of issue | Closing date": `<p>Date of issue | Closing date</p><p>${today} | ${later}</p>`,
    "Date of issue | Closing date (table)": `<table><tr><td>Date of issue</td><td>Closing date</td></tr><tr><td>${today}</td><td>${later}</td></tr></table>`,
    "Advertised | Closing date": `<table><tr><th>Advertised</th><th>Closing date</th></tr><tr><td>${today}</td><td>${later}</td></tr></table>`,
    "Date de publication | Date limite": `<table><tr><th>Date de publication</th><th>Date limite</th></tr><tr><td>13 décembre 2026</td><td>2 janvier 2027</td></tr></table>`,
    // The label over the application period: run together into one line, the period's first day (the posting date) followed the label.
    "Application deadline over the period": `<div class="label">Application deadline</div><div class="value">${today} to ${later}</div>`,
    "Fecha de publicación | Fecha límite": `<table><tr><th>Fecha de publicación</th><th>Fecha límite</th></tr><tr><td>13 de diciembre de 2026</td><td>2 de enero de 2027</td></tr></table>`,
  };
  for (const [name, html] of Object.entries(layouts)) {
    it(`"${name}" gives no closing date (not the posting date)`, () => {
      at("2026-12-13T12:00:00Z");
      expect(factsFromPage("Programme Analyst", "https://jobs.example.org/job/1", `<main>${html}<p>The analyst supports the programme team.</p></main>`)?.deadline ?? null).toBeNull();
    });
  }
  it("same-line forms: a posting label with no date of its own before the label, or between the label and the date", () => {
    expect(extractDeadline("Posted on Application deadline 13 December 2026 2 January 2027")).toBeNull();
    expect(extractDeadline("Date de publication Date limite 13 décembre 2026 2 janvier 2027")).toBeNull();
    expect(extractDeadline("Closing date | Posted on 13 December 2026")).toBeNull();
    // Still read: the posting label carries its own date first, or there is no other label.
    expect(extractDeadline("Posted on 13 December 2026, closing date 2 January 2027")).toBe("2027-01-02");
    expect(extractDeadline("This post is open to all nationalities. Closing date: 2 January 2027")).toBe("2027-01-02");
    expect(extractDeadline("Deadline to apply\n2 January 2027\nDuty station")).toBe("2027-01-02");
  });
  it("a closing date on or before the day the vacancy was published, in any time zone, is dropped", () => {
    expect(latestDayOf("2026-12-13T09:00:00Z")).toBe("2026-12-13");
    expect(latestDayOf("2026-12-13T20:00:00Z")).toBe("2026-12-14"); // already the 14th east of UTC+4
    expect(closingAfterPublished("2026-12-13", latestDayOf("2026-12-13T09:00:00Z"))).toBeNull();
    expect(closingAfterPublished("2026-12-14", latestDayOf("2026-12-13T20:00:00Z"))).toBeNull();
    expect(closingAfterPublished("2026-12-14", latestDayOf("2026-12-13T09:00:00Z"))).toBe("2026-12-14");
    expect(closingAfterPublished("2027-01-02", null)).toBe("2027-01-02");
  });
});

describe("medium 4: Workday places", () => {
  const w = (seg: string) => `https://acme.wd3.myworkdayjobs.com/en-US/External/job/${seg}/Field-Officer_R123`;
  it("country alone, town then country, and country first are read again", () => {
    expect(placeFromWorkdayUrl(w("Mexico"))).toMatchObject({ countryCode: "MX", city: null });
    expect(placeFromWorkdayUrl(w("Tapachula-Mexico"))).toMatchObject({ countryCode: "MX", city: "Tapachula" });
    expect(placeFromWorkdayUrl(w("Monterrey-Mexico"))).toMatchObject({ countryCode: "MX", city: "Monterrey" });
    expect(placeFromWorkdayUrl(w("Georgia"))).toMatchObject({ countryCode: "GE", city: null });
    expect(placeFromWorkdayUrl(w("Batumi-Georgia"))).toMatchObject({ countryCode: "GE", city: "Batumi" });
    expect(placeFromWorkdayUrl(w("Kenya-Nairobi"))).toMatchObject({ countryCode: "KE", city: "Nairobi" });
    expect(placeFromWorkdayUrl(w("Jordan-Amman"))).toMatchObject({ countryCode: "JO", city: "Amman" });
  });
  it("a US address, or a town we know elsewhere, still gives no Georgia, Mexico or Jersey", () => {
    for (const seg of ["Atlanta-Georgia", "Atlanta-Georgia-United-States", "USA-Georgia-Atlanta", "Georgia-USA", "Georgia-US", "New-Mexico", "Albuquerque-New-Mexico", "Jersey-City-New-Jersey", "Paris-Kenya"]) {
      expect(placeFromWorkdayUrl(w(seg)), seg).toBeNull();
    }
    expect(placeFromWorkdayUrl(w("Tbilisi-Georgia"))).toMatchObject({ countryCode: "GE", city: "Tbilisi" });
    expect(placeFromWorkdayUrl(w("Denver-CO-USA"))).toMatchObject({ countryCode: "US", city: "Denver" });
  });
});

describe("medium 5: several duty stations name no single country", () => {
  it("towns or countries in different countries give no place", () => {
    for (const v of ["Rome; Geneva", "Geneva or Nairobi", "Geneva / Nairobi", "Geneva & Nairobi", "Geneva and Nairobi", "Santiago or Lima"]) expect(certainPlace(v), v).toBeNull();
  });
  it("a US state after a comma is never the country of the same name", () => {
    expect(certainPlace("Lebanon, New Hampshire")).toBeNull();
    expect(certainPlace("Paris, Texas")).toBeNull();
    expect(certainPlace("Atlanta, Georgia")).toBeNull();
    expect(certainPlace("Tbilisi, Georgia")).toEqual({ countryCode: "GE", city: "Tbilisi" });
    expect(certainPlace("Lebanon")).toEqual({ countryCode: "LB", city: null });
  });
  it("one place is still read", () => {
    expect(certainPlace("Nairobi, Kenya")).toEqual({ countryCode: "KE", city: "Nairobi" });
    expect(certainPlace("San José, Costa Rica")).toEqual({ countryCode: "CR", city: "San José" });
    expect(certainPlace("Trinidad and Tobago")).toEqual({ countryCode: "TT", city: null });
  });
  it("as an import: 'Location: Rome; Geneva', 'Lebanon, New Hampshire', 'Atlanta, Georgia' give no country", () => {
    for (const [i, place] of ["Rome; Geneva", "Geneva or Nairobi", "Lebanon, New Hampshire", "Atlanta, Georgia", "Paris, Texas"].entries()) {
      const j = normalizeItem(item("Records Officer", `https://jobs.example.org/job/71${i}`, `<p>Location: ${place}</p>`), feed);
      expect(j.countryCode, place).toBeNull();
    }
    expect(normalizeItem(item("Records Officer", "https://jobs.example.org/job/7110", "<p>Location: Tbilisi, Georgia</p>"), feed).countryCode).toBe("GE");
    expect(normalizeItem(item("Records Officer", "https://jobs.example.org/job/7111", "<p>Location: Field office in Kenya</p>"), feed).countryCode).toBe("KE");
  });
});

describe("medium 6 and 7: town names several countries share", () => {
  it("Jalalabad names no country (Afghanistan and Kyrgyzstan)", () => {
    expect(DUTY_STATIONS.Jalalabad).toBeUndefined();
    expect(certainPlace("Jalalabad")).toBeNull();
    expect(normalizeItem(item("Field Officer", "https://jobs.example.org/job/7201", "<p>Duty station: Jalalabad</p>"), feed).countryCode).toBeNull();
  });
  it("a title ending with Santiago, Tripoli, Valencia or San José gets no country unless the country is named", () => {
    for (const t of ["Programme Officer, Santiago", "Logistics Assistant – Tripoli", "Finance Clerk - Valencia", "Driver, San José"]) {
      expect(placeFromTitle(t), t).toBeNull();
      expect(normalizeItem(item(t, `https://jobs.example.org/job/${t.length}`), feed).countryCode, t).toBeNull();
    }
    expect(placeFromTitle("Officer - Santiago, Chile")).toMatchObject({ countryCode: "CL", city: "Santiago" });
  });
});

describe("low 8: G5 as a name is not a grade", () => {
  it("'Liaison Officer to the G5' has no grade; a grade written as one still is", () => {
    expect(detectGrade("Liaison Officer to the G5", null)).toBeNull();
    expect(detectGrade("Adviser to the G20", null)).toBeNull();
    expect(detectGrade("IT Operations Assistant G5, Dushanbe", null)).toBe("G-5");
    expect(detectGrade("Programme Assistant G-5", null)).toBe("G-5");
    expect(detectGrade("Investigations Officer P4", null)).toBe("P-4");
  });
});

describe("low 9: a link whose query names the job is a vacancy link", () => {
  it("job, title, position… with any value", () => {
    expect(isVacancyLink("https://www.example.org/jobs/?job=programme-analyst")).toBe(true);
    expect(isVacancyLink("https://www.example.org/careers?title=Programme%20Analyst")).toBe(true);
    expect(isVacancyLink("https://www.example.org/jobs?position=driver")).toBe(true);
    expect(isVacancyLink("https://www.example.org/careers?lang=en")).toBe(false);
    expect(isVacancyLink("https://www.example.org/careers/")).toBe(false);
  });
});
