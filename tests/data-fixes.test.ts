import { describe, expect, it } from "vitest";
import { closingDayOf } from "@/lib/feeds/dates";
import { factsFromBoardPage, factsFromJobPosting, factsFromPdfText, factsFromSystem, factsFromPage } from "@/lib/feeds/vacancy-page";
import { boardFill, BOARD_RESOLVERS } from "@/lib/feeds/board-links";
import { withPageFacts } from "@/lib/feeds/sync";
import { detectGrade, fixMojibake, isRemotePlace, labelledPostedDate, normalizeGrade, normalizeItem, tidyPlaceText, knownOrgByName, type FeedContext } from "@/lib/feeds/extract";
import type { RawItem } from "@/lib/feeds/parse";
import { mayHaveClosedNote, saysUntilFilled } from "@/lib/until-filled";
import { stripBoardSummary, stripBoardText, tidySystemDates } from "@/lib/board-text";
import { openDayToday } from "@/lib/open-day";
import { applyLinkKind, isBareFrontPage } from "@/lib/apply-link";
import { cleanTitle, isJunkTitle } from "@/lib/feeds/title";
import { findDuplicates, type DedupeRow } from "@/lib/feeds/dedupe";
import { isLogoProtected } from "@/lib/feeds/logos";
import { labelledDeadline } from "@/lib/feeds/tidy";

const feed: FeedContext = { id: 1, name: "Test", defaultOrganization: null, contentPolicy: "full" };
const raw = (p: Partial<RawItem>): RawItem => ({
  guid: null, title: "", links: ["https://jobs.example.org/1"], summaryHtml: null, contentHtml: null,
  published: new Date().toUTCString(), updated: null, author: null, categories: [], sourceTitle: null, sourceUrl: null, ...p,
});
const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A job board's listing page as it comes: the board's own menus around one JobPosting record. */
function boardPage(validThrough: string, description: string, address = `"addressLocality":"Dhaka","addressCountry":"BD"`) {
  const ld = JSON.stringify({
    "@context": "https://schema.org/", "@type": "JobPosting", title: "Field Coordinator", description,
    identifier: { "@type": "PropertyValue", name: "Board", value: "91712881" }, datePosted: "2026-12-01T14:15:10-05:00",
    validThrough, employmentType: "CONTRACTOR", hiringOrganization: { "@type": "Organization", name: "International Rescue Committee" },
    jobLocation: { "@type": "Place", address: JSON.parse(`{"@type":"PostalAddress",${address}}`) },
  });
  return `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"Board"}]}</script>
<script type="application/ld+json">${ld}</script></head><body><nav><a href="/grades">By grade</a> Grade: P-5 Closing date: 1 January 2027</nav>
<main><h1>Field Coordinator</h1><div class="col-12 fs-5 text-center d-none">This position is no longer open.</div></main></body></html>`;
}

describe("facts from a job board's listing page (vacancies whose employer page turns robots away)", () => {
  it("reads the closing date, place, grade and contract from the record and the employer's own text, not the board's menus", () => {
    const end = ahead(10);
    const html = boardPage(`${end}T04:59:00+00:00`, "<p><strong>Grade:</strong> SC4</p><p><strong>Type of Contract:</strong> Service Contract</p><p>Duration: 12 Months</p><p>Duty Station: Dhaka</p><p>Requires 5 years of experience.</p>");
    const f = factsFromBoardPage("Field Coordinator", html)!;
    // 04:59 UTC is 23:59 in New York the evening before.
    expect(f.deadline).toBe(ahead(9));
    expect(f.countryCode).toBe("BD");
    expect(f.city).toBe("Dhaka");
    expect(f.grade).toBe("SC-4");
    // The board's own guess ("CONTRACTOR") is not used: the employer's text decides, or nothing.
    expect(f.jobType).not.toBe("Consultancy");
    expect(f.via).toBe("board");
  });

  it("prefers a closing date the employer's text labels over the record's", () => {
    const html = boardPage(`${ahead(30)}T12:00:00Z`, `<p>Closing date: ${ahead(20)}</p><p>Grade: NOB</p>`);
    const f = factsFromBoardPage("Programme Officer", html)!;
    expect(f.deadline).toBe(ahead(20));
    expect(f.grade).toBe("NO-B");
  });

  it("gives nothing for a page without a JobPosting record", () => {
    expect(factsFromBoardPage("Officer", "<html><body><main>Grade: P-3 Closing date: 1 January 2027</main></body></html>")).toBeNull();
  });

  it("reads only boards that allow it (the board listing page, never an employer's blocked one)", () => {
    expect(BOARD_RESOLVERS.some((r) => r.host.test("www.unjobnet.org"))).toBe(true);
    expect(BOARD_RESOLVERS.some((r) => r.host.test("unjobs.org"))).toBe(false);
  });

  it("fills only empty fields, and only a plausible closing date", () => {
    const facts = { deadline: ahead(9), countryCode: "BD", city: "Dhaka", locationText: "Dhaka, Bangladesh", jobType: "Temporary", grade: "SC-4", experienceYears: 5, languages: null };
    const empty = { deadline: null, country_code: null, location_text: null, job_type: null, grade: null, min_experience_years: null, languages: null };
    expect(boardFill(empty, facts)).toMatchObject({ deadline: ahead(9), grade: "SC-4", jobType: "Temporary", place: { countryCode: "BD" }, experienceYears: 5 });
    const full = { ...empty, deadline: ahead(3), country_code: "KE", location_text: "Nairobi", job_type: "Fixed-term", grade: "P-3", min_experience_years: 2 };
    expect(boardFill(full, facts)).toEqual({ deadline: null, place: null, jobType: null, grade: null, experienceYears: null, languages: null });
    expect(boardFill(empty, { ...facts, deadline: "2020-01-01" }).deadline).toBeNull();
  });

  it("keeps board facts on a re-import, after the feed's and the employer page's own", () => {
    const job = normalizeItem(raw({ title: "Field Coordinator", links: ["https://rescue.wd1.myworkdayjobs.com/en-US/External/job/Dhaka/Field-Coordinator_req123"] }), feed);
    const page = { page_deadline: null, page_country_code: null, page_city: null, page_location_text: null, page_job_type: null, page_grade: null, page_experience_years: null, page_languages: null };
    const board = { deadline: ahead(9), countryCode: "BD", city: "Dhaka", locationText: "Dhaka, Bangladesh", jobType: "Temporary", grade: "SC-4", experienceYears: null, languages: null };
    const j = withPageFacts(job, { ...page, board_facts: board });
    expect(j.deadline).toBe(ahead(9));
    expect(j.grade).toBe("SC-4");
    // The employer's page wins over the board.
    const k = withPageFacts(job, { ...page, page_deadline: ahead(8), page_grade: "G-5", board_facts: board });
    expect(k.deadline).toBe(ahead(8));
    expect(k.grade).toBe("G-5");
  });
});

describe("closing days from systems' timestamps", () => {
  it("reads a UTC time before 08:00 as the evening before, and anything else as written", () => {
    expect(closingDayOf("2026-12-29T04:59:00+00:00")).toBe("2026-12-28");
    expect(closingDayOf("2026-12-29T04:59:59.000Z")).toBe("2026-12-28");
    expect(closingDayOf("2026-11-30T20:59:00+00:00")).toBe("2026-11-30");
    expect(closingDayOf("2026-12-02T23:59:00+01:00")).toBe("2026-12-02");
    expect(closingDayOf("2026-12-28T00:00:00Z")).toBe("2026-12-28");
    expect(closingDayOf("2026-12-28")).toBe("2026-12-28");
    expect(closingDayOf("Wed Nov 18 06:00:00 UTC 2026")).toBe("2026-11-17");
    expect(closingDayOf("Wed Nov 18 12:00:00 UTC 2026")).toBe("2026-11-18");
    expect(closingDayOf("nonsense")).toBeNull();
  });

  it("UNDP's Oracle end date and grade field", () => {
    const end = ahead(8);
    const f = factsFromSystem("oracle", { items: [{ Title: "Finance Analyst", ExternalPostedEndDate: `${end}T04:59:00+00:00`, PrimaryLocation: "Kabul, Afghanistan", PrimaryLocationCountry: "AF",
      requisitionFlexFields: [{ Prompt: "Agency", Value: "UNDP" }, { Prompt: "Grade", Value: "NPSA-9" }, { Prompt: "Vacancy Type", Value: "National Personnel Service Agreement" }] }] });
    expect(f?.deadline).toBe(ahead(7));
    expect(f?.grade).toBe("NPSA-9");
  });

  it("a JobPosting record's validThrough in UTC (UNESCO, the World Bank)", () => {
    const html = `<script type="application/ld+json">{"@type":"JobPosting","title":"Officer","validThrough":"${ahead(6)}T03:59:00Z"}</script>`;
    expect(factsFromJobPosting(html)?.deadline).toBe(ahead(5));
  });
});

describe("open until the closing day ends in US Pacific time", () => {
  it("a New York deadline of 21 December is still open at 05:00 UTC on the 22nd", () => {
    expect(openDayToday(new Date("2026-12-22T05:00:00Z"))).toBe("2026-12-21");
    expect(openDayToday(new Date("2026-12-22T09:00:00Z"))).toBe("2026-12-22");
  });
});

describe("open until filled, and undated listings that may have closed", () => {
  it("reads the employer's wording", () => {
    expect(saysUntilFilled("<p>Applications will be reviewed on a rolling basis until the position is filled.</p>")).toBe(true);
    expect(saysUntilFilled("This vacancy is open until filled.")).toBe(true);
    expect(saysUntilFilled("Candidates are considered on an ongoing basis")).toBe(true);
    expect(saysUntilFilled("Closing date: Open")).toBe(true);
    expect(saysUntilFilled("We will fill the role of Rolling Stock Engineer.")).toBe(false);
    expect(saysUntilFilled("The position will be filled by an internal candidate.")).toBe(false);
  });
  it("notes an undated listing posted over 30 days ago", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    expect(mayHaveClosedNote({ deadline: null, published_at: new Date("2026-11-07T00:00:00Z"), first_seen_at: new Date() }, now)).toBe("Posted 45 days ago, may have closed");
    expect(mayHaveClosedNote({ deadline: null, published_at: null, first_seen_at: new Date("2026-12-10T00:00:00Z") }, now)).toBeNull();
    expect(mayHaveClosedNote({ deadline: null, until_filled: true, published_at: new Date("2026-10-01T00:00:00Z"), first_seen_at: new Date() }, now)).toBeNull();
  });
});

describe("closed-sounding board text and labelled deadlines", () => {
  it("drops the board's hidden 'no longer open' line from summaries (it is on every listing, open or not)", () => {
    expect(stripBoardSummary("Background The project … This position is no longer open. Before you apply We review listings for quality, report this job.")).toBe("Background The project …");
    const j = normalizeItem(raw({ title: "Programme Analyst", links: ["https://estm.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/37081", "https://www.unjobnet.org/jobs/detail/undp-programme-analyst-91712881"],
      summaryHtml: `<p>Apply on our site.</p><p>This position is no longer open.</p><p>Before you apply</p>` }), { ...feed, contentPolicy: "excerpt" });
    expect(j.summary).not.toMatch(/no longer open/i);
  });
  it("reads a labelled closing date anywhere in a long text (ICRC)", () => {
    const long = `<p>${"Your tasks include data management for the delegation. ".repeat(120)}</p><p>Application deadline: 22 November 2026</p>`;
    expect(labelledDeadline(long)).toBe("2026-11-22");
  });
});

describe("Apply links that open a website's front page", () => {
  it("knows a front page from a careers site or a vacancy", () => {
    expect(isBareFrontPage("https://prosperglobal.org")).toBe(true);
    expect(isBareFrontPage("https://nato.int/")).toBe(true);
    expect(isBareFrontPage("https://www.eurojobsites.com/")).toBe(true);
    expect(isBareFrontPage("https://careers.icrc.org/")).toBe(false);
    expect(isBareFrontPage("https://jobs.unicef.org/")).toBe(false);
    expect(isBareFrontPage("https://www.nato.int/cps/en/natohq/recruit-hq.htm")).toBe(false);
  });
  it("doesn't import an item whose only link is a front page", () => {
    expect(() => normalizeItem(raw({ title: "Country Director", links: ["https://prosperglobal.org"] }), feed)).toThrow(/front page/);
  });
  it("calls a Microsoft Forms link an application form", () => {
    expect(applyLinkKind("https://forms.cloud.microsoft/e/AbC123xyz", "Logistics Officer")).toBe("form");
  });
});

describe("employers, titles and duplicates", () => {
  it("files World Vision's Workday posts under World Vision, whatever the title starts with", () => {
    const j = normalizeItem(raw({ title: "Global Fund Grant Manager", links: ["https://worldvision.wd1.myworkdayjobs.com/en-US/WVI/job/Lusaka-Zambia/Global-Fund-Grant-Manager_JR12345"] }), feed);
    expect(j.organization?.name).toBe("World Vision");
  });
  it("rejects placeholder titles and repairs doubled ones", () => {
    expect(isJunkTitle("{{pageTitle}}")).toBe(true);
    expect(isJunkTitle("New Job")).toBe(true);
    expect(isJunkTitle("New Job Opportunities in Kenya")).toBe(false);
    expect(() => normalizeItem(raw({ title: "{{pageTitle}}" }), feed)).toThrow(/placeholder/);
    expect(cleanTitle("Staff Officer Staff Officer (Budget)")).toBe("Staff Officer (Budget)");
    expect(cleanTitle("Staffing Exercise : undefined")).toBe("Staffing Exercise");
    expect(cleanTitle("Senior Policy Officer")).toBe("Senior Policy Officer");
  });
  it("knows EPPO, EIF, UNFCCC, UNICC, Global Health EDCTP3 and Save the Children's other names", () => {
    expect(knownOrgByName("EPPO")?.type).toBe("EU institution");
    expect(knownOrgByName("European Investment Fund")?.short).toBe("EIF");
    expect(knownOrgByName("United Nations Framework Convention on Climate Change")?.type).toBe("UN system");
    expect(knownOrgByName("UNICC")?.type).toBe("UN system");
    expect(knownOrgByName("GHEDCTP3")?.name).toBe("Global Health EDCTP3 Joint Undertaking");
    expect(knownOrgByName("Save the Children International")?.name).toBe("Save the Children");
  });
  it("lists IAEA's two links to one requisition once", () => {
    const row = (id: number, o: Partial<DedupeRow>): DedupeRow => ({ id, organization_id: 7, title: "Laboratory Technician", country_code: "AT", deadline: null, apply_url: null, source_host: "iaea.taleo.net", ...o });
    const d = findDuplicates([
      row(6543, { title: "Laboratory Technician (FSCL)", apply_url: "https://iaea.taleo.net/careersection/ex/jobdetail.ftl?job=2026/0466&tz=GMT" }),
      row(6549, { title: "Laboratory Technician (FSCL), G5, IAEA", apply_url: "http://iaea.taleo.net/careersection/ex/jobdetail.ftl?lang=en&job=2026/0466" }),
    ]);
    expect(d.size).toBe(1);
    // Two different requisitions stay two listings.
    expect(findDuplicates([
      row(1, { apply_url: "https://iaea.taleo.net/careersection/ex/jobdetail.ftl?job=2026/0466" }),
      row(2, { apply_url: "https://iaea.taleo.net/careersection/ex/jobdetail.ftl?job=2026/0467" }),
    ]).size).toBe(0);
  });
});

describe("grades", () => {
  it("reads more forms and stores them one way", () => {
    expect(detectGrade("Programme Associate", "SC6")).toBe("SC-6");
    expect(detectGrade("Administrative Assistant G6", null)).toBe("G-6");
    expect(detectGrade("Programme Analyst", "NPSA 9")).toBe("NPSA-9");
    expect(detectGrade("Finance Associate", "LICA 9")).toBe("LICA-9");
    expect(detectGrade("Programme Officer NOB", null)).toBe("NO-B");
    expect(detectGrade("Office in Atlanta, GA", null)).toBeNull();
    expect(normalizeGrade("SC8")).toBe("SC-8");
    expect(normalizeGrade("GS-4")).toBe("G-4");
    expect(normalizeGrade("P-3")).toBe("P-3");
  });
});

describe("places", () => {
  it("tidies places written backwards, twice or garbled", () => {
    expect(tidyPlaceText("Juba Sudan Republic of South, South Sudan")).toBe("Juba, South Sudan");
    expect(tidyPlaceText("Dar es Salaam, Tanzania United Republic of")).toBe("Dar es Salaam, Tanzania");
    expect(fixMojibake("SÃ£o Paulo")).toBe("São Paulo");
    expect(fixMojibake("CÃ´te d'Ivoire")).toBe("Côte d'Ivoire");
    expect(fixMojibake("São Paulo")).toBe("São Paulo");
  });
  it("knows remote places", () => {
    for (const p of ["Home based", "Home-Based", "Fully Remote", "Anywhere", "Remote", "Remote, worldwide"]) expect(isRemotePlace(p), p).toBe(true);
    for (const p of ["Nairobi, Kenya", "Remote Sensing Unit, Rome", "Anywhere Street, London"]) expect(isRemotePlace(p), p).toBe(false);
    const j = normalizeItem(raw({ title: "Data Analyst", contentHtml: "<p>Duty Station: Home based</p>" }), feed);
    expect(j.isRemote).toBe(true);
  });
  it("files a mission's base abroad under the base's country", () => {
    const j = normalizeItem(raw({ title: "Logistics Assistant", contentHtml: "<p>Duty Station: Entebbe, Democratic Republic of the Congo</p>" }), feed);
    expect(j.countryCode).toBe("UG");
    expect(j.locationText).toBe("Entebbe, Uganda");
  });
});

describe("source dates in the text", () => {
  it("rewrites UN Careers' machine dates", () => {
    expect(tidySystemDates("<p>Posted Date : 11/10/2026 00:00:00 AM</p><p>Deadline : 12/21/2026 23:59:59 PM (New York time)</p>"))
      .toBe("<p>Posted Date: 10 November 2026</p><p>Deadline: 21 December 2026, 23:59 (New York time)</p>");
    expect(stripBoardText("<p>Deadline : 12/21/2026 11:59:59 PM</p>")).toBe("<p>Deadline: 21 December 2026, 23:59</p>");
  });
  it("uses the stated posting date when it is earlier than the feed's", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    expect(labelledPostedDate("Posted Date : 11/10/2026 00:00:00 AM", now)?.toISOString().slice(0, 10)).toBe("2026-11-10");
    expect(labelledPostedDate("Date posted: 3 December 2026", now)?.toISOString().slice(0, 10)).toBe("2026-12-03");
    expect(labelledPostedDate("Posted Date : 11/10/2030 00:00:00 AM", now)).toBeNull();
  });
});

describe("NATO's PDF vacancy notices", () => {
  it("reads the closing date from the text, and no NATO grade as a UN one", () => {
    const text = `NATO\nINTERNATIONAL STAFF\nVACANCY NOTICE\nTitle: Staff Officer (Budget)\nNATO Grade: A-2\nLocation: Brussels, Belgium\nCLOSING DATE: ${ahead(20)}\nApplications must be submitted via the recruitment system.`;
    const f = factsFromPdfText("Staff Officer (Budget)", text);
    expect(f?.deadline).toBe(ahead(20));
    expect(f?.countryCode).toBe("BE");
    expect(f?.grade).toBeNull();
  });
});

describe("emblems that need permission", () => {
  it("never serves NATO's or INTERPOL's emblem", () => {
    expect(isLogoProtected({ name: "NATO", org_type: "International organization" })).toBe(true);
    expect(isLogoProtected({ name: "NATO Support and Procurement Agency", short_name: "NSPA" })).toBe(true);
    expect(isLogoProtected({ name: "INTERPOL" })).toBe(true);
    expect(isLogoProtected({ name: "Donato Foundation", website: "https://donato.org" })).toBe(false);
  });
});

it("factsFromPage still reads microdata dates the same way", () => {
  const html = `<html><body><h1>Officer</h1><meta itemprop="validThrough" content="Wed Nov 18 06:00:00 UTC 2026"><span itemprop="addressCountry">Guatemala</span></body></html>`;
  expect(factsFromPage("Officer", "https://jobs.example.org/1", html)?.countryCode).toBe("GT");
});
