/**
 * The December 2026 accuracy audit (56 live vacancies compared with the employers' own pages): one
 * group of tests per finding, with the strings the employers' pages and the feeds really carried.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { extractDeadline, findDate, numericOrderFor } from "@/lib/feeds/dates";
import { detectGrade, detectLanguageRequirements, isPlaceText, ItemSkipped, normalizeGrade, normalizeItem, placeFromWorkdayUrl, staffAppointment, stripEmptyFields, unicefLinkPlace, withoutEmptyFields } from "@/lib/feeds/extract";
import { explicitPlace, factsFromPage, factsFromSystem, factsFromText, pageSaysClosed, taleoText, workdayApiUrl } from "@/lib/feeds/vacancy-page";
import { employerFromAccount, headquartersFromLink, isStandingPoolTitle, notAVacancy, REMOVED } from "@/lib/feeds/tidy";
import { isVacancyLink } from "@/lib/feeds/employer-link";
import { findDuplicates, linkKey, type DedupeRow } from "@/lib/feeds/dedupe";
import { contactedHost, workdayAccount } from "@/lib/feeds/enrich";
import { cleanTitle } from "@/lib/feeds/title";
import type { RawItem } from "@/lib/feeds/parse";

const page = (name: string) => readFileSync(path.join(__dirname, "fixtures/pages", name), "utf8");

/** The fixtures' dates are judged as of the audit (a closing date long past is not believed). */
function atAuditTime() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T12:00:00Z"));
  onTestFinished(() => { vi.useRealTimers(); });
}

describe("1. a filled vacancy is closed even when its closing date is still ahead", () => {
  it("EBRD: 'Sorry, this position has been filled.' closes a dated listing", () => {
    expect(pageSaysClosed(page("ebrd-filled.html"), true)).toBe(true);
    expect(pageSaysClosed(page("ebrd-filled.html"))).toBe(true);
  });
  it("open vacancies' real pages say nothing of the kind (CERN, UNOPS, Council of Europe, OSCE, EEAS, AfDB)", () => {
    for (const name of ["cern-fellow.html", "unops-wau.html", "coe-strasbourg.html", "coe-organisation-wide.html", "osce-dushanbe.html", "eeas-headquarters.html", "afdb-vacancy.html"]) {
      expect(pageSaysClosed(page(name), true), name).toBe(false);
      expect(pageSaysClosed(page(name)), name).toBe(false);
    }
  });
  it("counts the plain statements for a dated listing", () => {
    for (const said of [
      "Sorry, this position has been filled.",
      "This vacancy has been withdrawn.",
      "This job posting has been cancelled",
      "The position is no longer available.",
      "This position is no longer accepting applications.",
      "We are no longer accepting applications for this position.",
      "Applications for this vacancy are now closed.",
      "This job has expired.",
    ]) expect(pageSaysClosed(`<main><h1>Finance Officer</h1><p>${said}</p></main>`, true), said).toBe(true);
  });
  it("does not close a dated listing on ordinary wording", () => {
    for (const said of [
      "Positions filled on a rolling basis.",
      "Positions are filled on a rolling basis, so apply early.",
      "Applications are reviewed on a rolling basis until the position is filled.",
      "The vacancy may be closed early if the position has been filled.",
      "Once the position has been filled, all candidates will be informed.",
      "The post is filled at the P-3 level.",
      "This position is closed to external candidates.",
      "This vacancy is closed to applicants who are not nationals of Kenya.",
      "We are no longer accepting applications by email; please apply through the portal.",
      "Applications are closed on 21 December 2026 at midnight.",
      "The job you are looking for is no longer available.", // a soft-404 text: an undated listing only
      "The deadline for applications has passed for the first round; the second round is open.",
    ]) expect(pageSaysClosed(`<main><h1>Finance Officer</h1><p>${said}</p></main>`, true), said).toBe(false);
  });
  it("keeps the wider wording for undated listings, but never a condition or a rule", () => {
    expect(pageSaysClosed("<main><p>Sorry, the job you are looking for is no longer available.</p></main>")).toBe(true);
    expect(pageSaysClosed("<main><p>Applications are reviewed on a rolling basis until the position is filled.</p></main>")).toBe(false);
    expect(pageSaysClosed("<main><p>The vacancy is closed to external candidates.</p></main>")).toBe(false);
    // Outside the page's main content it never counts.
    expect(pageSaysClosed("<nav>This position has been filled</nav><main><h1>Finance Officer</h1><p>Apply by sending your CV.</p></main>", true)).toBe(false);
  });
});

describe("2. closing dates the employer states", () => {
  it("AfDB: 'Closing Date: 21-Dec-2026', Abidjan and grade PL5", () => {
    atAuditTime();
    const f = factsFromPage("Senior Case Management Officer, BIRM", "https://www.afdb.org/en/vacancy/senior-case-management-officer-birm-99094", page("afdb-vacancy.html"));
    expect(f).toMatchObject({ deadline: "2026-12-21", countryCode: "CI", city: "Abidjan", grade: "PL5" });
  });
  it("AfDB's grade is kept as written and never read as a P grade", () => {
    expect(detectGrade("Senior Case Management Officer, BIRM", "PL5")).toBe("PL5");
    expect(normalizeGrade("PL5")).toBe("PL5");
    expect(normalizeGrade("PL-5")).toBe("PL5");
    expect(normalizeGrade("P4")).toBe("P-4");
  });
  it("CERN: 'Before 10/01/2027 at 23:59 (Geneva Time)' is 10 January, day first", () => {
    atAuditTime();
    const f = factsFromPage("RF and Microwave Engineer", "https://careers.cern/jobs/sy-rf-mks-2026-190-grap-2/", page("cern-fellow.html"));
    expect(f?.deadline).toBe("2027-01-10");
    // The same line on another site names no closing date (no label, order unknown).
    expect(factsFromPage("RF and Microwave Engineer", "https://example.org/jobs/1", page("cern-fellow.html"))?.deadline ?? null).toBeNull();
  });
  it("UNHCR (Workday): 'Deadline for Applications' with the date on the next line, grade LICA6", () => {
    atAuditTime();
    // Workday's own job data for the vacancy (its description cut after the first fields).
    const data = JSON.parse(page("workday-unhcr.json")) as { jobPostingInfo: { jobDescription: string; endDate: string } };
    const description = data.jobPostingInfo.jobDescription;
    expect(data.jobPostingInfo.endDate).toBe("2026-12-15"); // the posting comes down the day after the stated deadline
    const f = factsFromSystem("workday", data);
    expect(f).toMatchObject({ deadline: "2026-12-14", countryCode: "IN", city: "New Delhi", grade: "LICA-6" });
    // The same fields as the page's own summary runs them together.
    expect(extractDeadline("Deadline for Applications December 14, 2026 Hardship Level (not applicable for home-based) B Family Type (not applicable for home-based) Family Staff Member / Affiliate Type UNOPS LICA6 Target Start Date 2027-01-01")).toBe("2026-12-14");
    // As page text.
    expect(factsFromText("Protection Associate", "https://unhcr.wd3.myworkdayjobs.com/External/job/New-Delhi-India/Protection-Associate_JR2669670-1", `<main>${description}</main>`)).toMatchObject({ deadline: "2026-12-14", grade: "LICA-6" });
  });
  it("a label alone on its line takes only a next line that starts with a date", () => {
    expect(extractDeadline("Closing date\n21-Dec-2026")).toBe("2026-12-21");
    expect(extractDeadline("Application deadline:\nMonday, 21 December 2026 (23:59 GMT)")).toBe("2026-12-21");
    expect(extractDeadline("Apply before the deadline\nPosted: 1 December 2026")).toBeNull();
    expect(extractDeadline("Deadline\nTarget Start Date\n2027-01-01")).toBeNull();
    // Unchanged: the date in the rest of the label's sentence.
    expect(extractDeadline("Closing date: 21 December 2026")).toBe("2026-12-21");
  });
  it("numbers-only dates are read day first only on sites known to write them so", () => {
    expect(findDate("05/01/2027")).toBeNull();
    expect(findDate("05/01/2027", "dmy")).toBe("2027-01-05");
    expect(findDate("13/12/2026")).toBe("2026-12-13");
    expect(numericOrderFor("jobs.ebrd.com")).toBe("dmy");
    expect(numericOrderFor("careers.cern")).toBe("dmy");
    expect(numericOrderFor("jobs.unicef.org")).toBeUndefined();
    atAuditTime();
    const ebrd = "<main><p>Requisition ID</p><p>37226</p><p>Office Country: United Kingdom</p><p>Office City: London</p><p>Posting End Date: 05/01/2027</p></main>";
    expect(factsFromText("Technology Director", "https://jobs.ebrd.com/job/London-Technology-Director/1456191433/", ebrd)?.deadline).toBe("2027-01-05");
    expect(factsFromText("Technology Director", "https://jobs.example.org/job/1456191433/", ebrd)?.deadline ?? null).toBeNull();
  });
});

const item = (title: string, link: string, body = "", extra: Partial<RawItem> = {}): RawItem =>
  ({ guid: null, title, links: [link], summaryHtml: null, contentHtml: body, published: null, updated: null, author: null, categories: [], sourceTitle: null, sourceUrl: null, ...extra });
const feed = { id: 1, name: "test", defaultOrganization: null, contentPolicy: "full" as const };
const skipped = (fn: () => unknown): string | null => { try { fn(); return null; } catch (e) { if (e instanceof ItemSkipped) return e.message; throw e; } };

describe("3. the recruitment account decides the employer, not the first words of the title", () => {
  const link = "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Bangui-Central-African-Republic/Global-Fund-Grant-Finance-Manager_JR54024-1";
  it("World Vision's 'Global Fund Grant Finance Manager' is World Vision's at import", () => {
    const j = normalizeItem(item("Global Fund Grant Finance Manager", link), feed);
    expect(j.organization?.name).toBe("World Vision");
    expect(j.title).toBe("Global Fund Grant Finance Manager");
  });
  it("a listing already filed under The Global Fund moves to World Vision and gets its title back", () => {
    expect(employerFromAccount("Grant Finance Manager", link, "The Global Fund", "Global Fund")).toEqual({ org: "World Vision", title: "Global Fund Grant Finance Manager" });
    // "M-E-Manager--Global-Fund_JR54071": the employer moves; the title is left as it is.
    expect(employerFromAccount("M&E Manager", "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Honiara-Solomon-Islands/M-E-Manager--Global-Fund_JR54071", "The Global Fund", "Global Fund")).toEqual({ org: "World Vision", title: "M&E Manager" });
  });
  it("leaves alone a listing on its own employer's account, and links that name no employer", () => {
    expect(employerFromAccount("Advisor, Partnerships", "https://theglobalfund.wd1.myworkdayjobs.com/External/job/Geneva/Advisor--Partnerships_JR1234", "The Global Fund", "Global Fund")).toBeNull();
    expect(employerFromAccount("Programme Analyst", "https://estm.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/38468", "UNFPA", "UNFPA")).toBeNull();
    expect(employerFromAccount("Driver", "https://theirc.wd1.myworkdayjobs.com/en-US/External_Careers/job/Amman-Jordan/Driver_JR00006448", "Some Local NGO", null)).toBeNull();
  });
});

describe("4. what is not a vacancy is not listed", () => {
  const live = { apply_host: "example.org", description_html: null, deadline: "2026-12-28", settled: true };
  const now = new Date("2026-12-13T12:00:00Z");
  it("a tender already listed is taken down by the tidy pass (the import's title rule never looked at existing listings)", () => {
    const title = "Invitation to submit offers for local consultancy services – EU4RIVERS";
    const url = "https://www.eeas.europa.eu/delegations/albania/invitation-submit-offers-local-consultancy-services-eu4rivers-1_en";
    expect(notAVacancy({ ...live, title, apply_url: url, apply_host: "eeas.europa.eu" }, now)).toBe(REMOVED.tender);
    expect(skipped(() => normalizeItem(item(title, url), feed))).toMatch(/tender/);
  });
  it("Inoreader's page-change notice (EPSO's 'Open competitions for permanent staff') is not imported, and taken down", () => {
    const body = "<p>Inoreader has detected a change in the selected text.</p><h1>Open competitions for permanent staff</h1><p>EPSO competitions are designed to draw up reserve lists – pools of successful candidates from which the institutions, bodies, and agencies of the European Union can recruit when a suitable position becomes available.</p>";
    const url = "https://eu-careers.europa.eu/en/open-competition-permanent-staff#20261209-120312";
    expect(skipped(() => normalizeItem(item("Open competitions for permanent staff | EU Careers", url, body), { ...feed, defaultOrganization: "EPSO (EU institutions)" }))).toMatch(/web page changed/);
    expect(notAVacancy({ ...live, title: "Open competitions for permanent staff | EU Careers", apply_url: url, apply_host: "eu-careers.europa.eu", description_html: body, deadline: null }, now)).toBe(REMOVED.notice);
    // A vacancy whose text merely mentions the reader is a vacancy.
    expect(skipped(() => normalizeItem(item("Finance Officer", "https://jobs.example.org/job/12345", "<p>Duty station: Geneva</p><p>We use Inoreader to follow the news.</p>"), feed))).toBeNull();
  });
  it("the American Heart Association (a US charity, outside the site's scope) is stopped by its website", () => {
    expect(skipped(() => normalizeItem(item("Program Manager, Get With The Guidelines®-Stroke", "https://heart.jobs/jobs/12345-program-manager"), feed))).toMatch(/outside this site's scope/);
    expect(notAVacancy({ ...live, title: "Project Coordinator, National Field Advocacy", apply_url: "https://heart.jobs/", apply_host: "heart.jobs", deadline: null }, now)).toBe(REMOVED.scope);
    // A job board's copy whose only employer link is the charity's site.
    const board = "<p>Dallas (United States of America)</p><p>The American Heart Association has an excellent opportunity for a Program Manager.</p><p>How to apply: <a href=\"https://heart.jobs/\">heart.jobs</a></p>";
    expect(skipped(() => normalizeItem(item("AHA Program Manager, Get With The Guidelines®-Stroke", "https://unjobs.org/vacancies/1762950000000", board), feed))).toMatch(/outside this site's scope/);
  });
  it("standing rosters and talent pools go when they have no closing date, or a far one; a roster call with a near date stays", () => {
    for (const t of ["Global Roster – Child Protection Technical Advisor", "Roster-Cabin Safety Expert", "Expert Roster: Energy Access Consultants", "International Consultant Pool: Employee Relations, HR Investigations and ER People Team Training", "Part-Time Language Teachers (Chinese) – Candidate Pool", "Call for CVs: Immigration and Border Management Expert Roster"]) expect(isStandingPoolTitle(t), t).toBe(true);
    for (const t of ["Emergency Officer – CST 2 (Roster)", "National consultant for strengthening institutional and human capacity of the Parliament (SSA) – Roster Call", "General Service (GS) Roster for G4 and G5 Standard Positions", "Storekeeper Roster SC-5", "Global Internship Roster 2026", "Impact Assurance Advisor Consultant Roster", "Roster of Consultants – Asia-Pacific Hub", "WCARO – Youth, Peace, and Security (YPS) Consultant Roster"]) expect(isStandingPoolTitle(t), t).toBe(true);
    for (const t of ["Human Resources Specialist, Talent Management", "Pool Maintenance Technician", "Database Administrator", "Roster Management Officer", "Deployment Roster Coordinator", "Rostering Assistant", "General Applications Developer"]) expect(isStandingPoolTitle(t), t).toBe(false);
    const url = "https://estm.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1009";
    expect(notAVacancy({ ...live, title: "Roster-Cabin Safety Expert", apply_url: url, deadline: "2028-01-01" }, now)).toBe(REMOVED.pool);
    expect(notAVacancy({ ...live, title: "Global Roster – Child Protection Technical Advisor", apply_url: url, deadline: null }, now)).toBe(REMOVED.pool);
    expect(notAVacancy({ ...live, title: "General Service (GS) Roster for G4 and G5 Standard Positions", apply_url: url, deadline: "2027-01-04" }, now)).toBeNull();
    // Not yet: the employer's page hasn't been looked at, so a closing date may still be found.
    expect(notAVacancy({ ...live, title: "Storekeeper Roster SC-5", apply_url: url, deadline: null, settled: false }, now)).toBeNull();
  });
});

describe("5. duty stations", () => {
  it("reads Workday's long country names in a vacancy address (World Vision in Kinshasa, WFP)", () => {
    const place = (seg: string) => placeFromWorkdayUrl(`https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/${seg}/Associate-Director---Financial-Operations_JR48814`);
    expect(place("Kinshasa-Congo-The-Democratic-Republic-Of-The")).toEqual({ countryCode: "CD", city: "Kinshasa", locationText: "Kinshasa, Democratic Republic of the Congo" });
    expect(place("Kalemie-Congo-The-Dem-RepOf")).toMatchObject({ countryCode: "CD", city: "Kalemie" });
    expect(place("Brazzaville-Congo-The-Republic-Of")).toMatchObject({ countryCode: "CG", city: "Brazzaville" });
    expect(place("Renk-Sudan-Republic-of-South")).toMatchObject({ countryCode: "SS", city: "Renk" });
    expect(place("Khartoum-Sudan-The-Republic-Of")).toMatchObject({ countryCode: "SD", city: "Khartoum" });
    expect(place("Port-au-Prince-Haiti-The-Republic-Of")).toMatchObject({ countryCode: "HT", city: "Port-au-Prince" });
    expect(place("Abuja-Nigeria-The-Federal-RepO")).toMatchObject({ countryCode: "NG", city: "Abuja" });
    expect(place("Dar-es-Salaam-Tanzania-United-Republic-Of")).toMatchObject({ countryCode: "TZ", city: "Dar es Salaam" });
    expect(place("Antananarivo-Madagascar-The-Democratic")).toMatchObject({ countryCode: "MG", city: "Antananarivo" });
    // Unchanged, and never a guess.
    expect(place("Bukavu-Democratic-Republic-of-the-Congo")).toMatchObject({ countryCode: "CD", city: "Bukavu" });
    expect(place("Bangui-Central-African-Republic")).toMatchObject({ countryCode: "CF", city: "Bangui" });
    expect(place("Cairo-Egypt-Republic-of")).toMatchObject({ countryCode: "EG", city: "Cairo" });
    for (const seg of ["Off-Site", "Global-Global", "Worldwide", "BRCR---Palong", "Cabo-Delgado", "Vision-Fund-Office-Aculco"]) expect(place(seg), seg).toBeNull();
  });
  it("Workday's job data: World Vision's Kinshasa post, and PAHO's 'Off Site' is no place in the United States", () => {
    atAuditTime();
    expect(factsFromSystem("workday", JSON.parse(page("workday-worldvision.json")))).toMatchObject({ deadline: "2027-01-08", countryCode: "CD", city: "Kinshasa", locationText: "Kinshasa, Democratic Republic of the Congo" });
    expect(factsFromSystem("workday", JSON.parse(page("workday-irc.json")))).toMatchObject({ deadline: "2026-12-17", countryCode: "JO", city: "Amman" });
    const paho = factsFromSystem("workday", { jobPostingInfo: { title: "PAHO Consultant - Climate Change and Health", location: "Off Site", country: { descriptor: "United States" }, jobRequisitionLocation: { descriptor: "Off Site", country: { descriptor: "United States", alpha2Code: "US" } }, endDate: "2026-12-27", timeType: "Full time", jobDescription: "" } });
    expect(paho).toMatchObject({ deadline: "2026-12-27", countryCode: null, city: null, locationText: null });
  });
  it("asks Workday's shared address for an employer's Workday link, one request at a time for all employers on it", () => {
    const irc = "https://theirc.wd1.myworkdayjobs.com/en-US/External_Careers/job/Amman-Jordan/MEAL-Support-Service-Contractor_JR00006448";
    expect(workdayApiUrl(irc)).toBe("https://wd1.myworkdaysite.com/wday/cxs/theirc/External_Careers/job/Amman-Jordan/MEAL-Support-Service-Contractor_JR00006448");
    expect(workdayApiUrl("https://unhcr.wd3.myworkdayjobs.com/External/job/New-Delhi-India/Protection-Associate_JR2669670-1")).toBe("https://wd3.myworkdaysite.com/wday/cxs/unhcr/External/job/New-Delhi-India/Protection-Associate_JR2669670-1");
    expect(workdayApiUrl(irc, false)).toBe("https://theirc.wd1.myworkdayjobs.com/wday/cxs/theirc/External_Careers/job/Amman-Jordan/MEAL-Support-Service-Contractor_JR00006448");
    expect(contactedHost(irc, "theirc.wd1.myworkdayjobs.com")).toBe("wd1.myworkdaysite.com");
    expect(contactedHost("https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Kampala-Uganda/Driver_JR1", "worldvision.wd1.myworkdayjobs.com")).toBe("wd1.myworkdaysite.com");
    expect(contactedHost("https://careers.cern/jobs/sy-rf-mks-2026-190-grap-2/", "careers.cern")).toBe("careers.cern");
    // "Not found" closes a listing only once another job of the same employer's site has answered (recheckUndatedJobs).
    expect(workdayAccount(irc)).toBe("theirc/external_careers");
    expect(workdayAccount("https://wd3.myworkdaysite.com/recruiting/wfp/job_openings/job/Rome-Italy/Investigations-Officer-P4_JR129107")).toBe("wfp/job_openings");
    expect(workdayAccount("https://careers.cern/jobs/sy-rf-mks-2026-190-grap-2/")).toBeNull();
  });
  it("UNOPS: 'Duty Station(s)' with 'Wau' on the next line", () => {
    atAuditTime();
    const f = factsFromPage("Community and Rural Development Senior Associate", "https://careers.unops.org/careersmarketplace/JobDetail/Community-and-Rural-Development-Senior-Associate/4871", page("unops-wau.html"));
    expect(f).toMatchObject({ countryCode: "SS", city: "Wau", deadline: "2026-12-17" });
  });
  it("Council of Europe: 'Duty station' / 'Strasbourg'; 'Organisation-wide' is no place and gets no headquarters default", () => {
    atAuditTime();
    expect(factsFromPage("Visitors' Guide", "https://talents.coe.int/careersmarketplace/JobDetail/Visitors-Guide/1690", page("coe-strasbourg.html"))).toMatchObject({ countryCode: "FR", city: "Strasbourg", deadline: "2027-01-11" });
    const wide = factsFromPage("Deputy Heads of Council of Europe Offices", "https://talents.coe.int/careersmarketplace/JobDetail/Deputy-Heads-of-Council-of-Europe-Offices/1562", page("coe-organisation-wide.html"));
    expect(wide).toMatchObject({ countryCode: null, city: null, locationText: null, deadline: "2027-01-18" });
  });
  it("OSCE: 'Location: TAJ - OSCE Programme Office in Dushanbe, Dushanbe' far down the page", () => {
    atAuditTime();
    expect(factsFromPage("Storekeeper (G4)", "https://vacancies.osce.org/jobs/storekeeper-g4-5196", page("osce-dushanbe.html"))).toMatchObject({ countryCode: "TJ", city: "Dushanbe", locationText: "Dushanbe, Tajikistan", deadline: "2026-12-30" });
  });
  it("EEAS: the page's 'Location' / 'Brussels'; and an address that says headquarters", () => {
    atAuditTime();
    const url = "https://www.eeas.europa.eu/eeas/procurement-officer-contract-agent-fgiv-eeas-headquarters-rmtso2-job-no-533240_en";
    expect(factsFromPage("Procurement Officer", url, page("eeas-headquarters.html"))).toMatchObject({ countryCode: "BE", city: "Brussels", deadline: "2026-12-21" });
    expect(headquartersFromLink(url)).toEqual({ city: "Brussels", country: "BE" });
    expect(headquartersFromLink("https://www.eeas.europa.eu/eeas/policy-officer-fgiv-eeas-headquaters-polafrica2-job-no-345529_en")).toEqual({ city: "Brussels", country: "BE" });
    expect(headquartersFromLink("https://www.eeas.europa.eu/delegations/kenya/vacancy-announcement-post-human-resources-officer-ref-echohronro_en")).toBeNull();
    expect(headquartersFromLink("https://www.afdb.org/en/vacancy/senior-case-management-officer-birm-99094")).toBeNull();
  });
  it("a place label's value counts only when it is certain", () => {
    expect(explicitPlace("About us\nLocation: TAJ - OSCE Programme Office in Dushanbe, Dushanbe\nIssue Date: Dec 9, 2026")).toMatchObject({ countryCode: "TJ", city: "Dushanbe" });
    expect(explicitPlace("PLACE and DATE OF EMPLOYMENT\nEEAS Headquarters, Brussels, Belgium\nPost available: immediately")).toMatchObject({ countryCode: "BE", city: "Brussels" });
    expect(explicitPlace("Duty station\nOrganisation-wide\nGrade\nA1/A2")).toBeNull();
    expect(explicitPlace("Location\nApply now\nShare this job")).toBeNull();
    expect(explicitPlace("Location: Kenya, Uganda and Tanzania")).toBeNull();
    expect(explicitPlace("Duty Station: Business Analysis Team, SGIS")).toBeNull();
  });
  it("'Off Site', 'Multiple Duty Station' and a unit's name are not places", () => {
    for (const v of ["Off Site", "Multiple Duty Station, Multiple Duty Station", "Multiple Duty StationDuration", "Various Locations, Various Locations", "Organisation-wide", "As indicated in Annex 1", "Business Analysis Team, SGIS", "General Legal Section, OLA", "Network and Telecommunications Unit, MTIT"]) expect(isPlaceText(v), v).toBe(false);
    for (const v of ["Naqoura", "Wau", "TAJ - OSCE Programme Office in Dushanbe, Dushanbe", "Nairobi, Kenya", "Home Working, Indonesia", "Western Division, Fiji"]) expect(isPlaceText(v), v).toBe(true);
    // INTERPOL's feed: no town, no country.
    const j = normalizeItem(item("SECONDMENT HR Generalist", "https://209400.jobs2web.com/job/Multiple-Duty-Station-SECONDMENT-HR-Generalist/1458100300/", "<p>Location: Multiple Duty Station, Multiple Duty Station</p><p>VACANCY NOTICE 1951</p>"), feed);
    expect(j).toMatchObject({ countryCode: null, city: null, locationText: null });
  });
  it("IAEA (Taleo): the unit 'SGIS-Business Analysis Team' is not read as 'Country-City'", () => {
    const fields = ["Business Analyst(P3)", "2026/0453 (010322)", "SGIS-Business Analysis Team", "Austria-Vienna-Vienna-IAEA Headquarters", "2026-12-03, 9:38:26 AM", "2026-12-30, 11:59:00 PM", "P-3"];
    const html = (parts: string[]) => `<input type="hidden" id="initialHistory" value="${parts.join("!|!")}" />`;
    expect(taleoText(html(fields))).not.toMatch(/Business Analysis Team/);
    expect(taleoText(html(fields))).toMatch(/Grade: P-3/);
    // A real "Country-City" still is.
    expect(taleoText(html(["Economist", "Italy-Rome", "13/Nov/2026", "04/Dec/2026, 11:59:00 PM", "P-3"]))).toMatch(/Duty station: Rome, Italy/);
  });
  it("UNICEF: remote work for Addis Ababa posted by New York is remote, not in the United States", () => {
    const url = "https://jobs.unicef.org/jobs/consultant-for-2027-africa-strategy-workplan-unicef-global-programme-division-gpd-economic-social-policy-addis-ababa-ethiopia-2-months-remote-597524-united-states-new-york";
    expect(unicefLinkPlace(url)).toEqual({ remote: true, conflict: true, officeCountries: ["US"] });
    const j = normalizeItem(item("Africa Strategy Workplan Consultant", url, "<p>Location: United States</p><p>Support UNICEF’s Africa Strategy by drafting the 2027 workplan.</p>"), feed);
    expect(j).toMatchObject({ isRemote: true, countryCode: null, city: null, locationText: null });
    // A post at the office that posted it keeps its place.
    const nairobi = "https://jobs.unicef.org/jobs/programme-officer-p-3-nairobi-kenya-597001-kenya-nairobi";
    expect(unicefLinkPlace(nairobi)).toMatchObject({ remote: false, conflict: false });
    expect(unicefLinkPlace("https://jobs.unicef.org/jobs/remote-sensing-specialist-p-3-597002-kenya-nairobi")?.remote).toBe(false);
    expect(unicefLinkPlace("https://jobs.unicef.org/jobs/consultant-data-analysis-home-based-3-months-597003-switzerland-geneva")?.remote).toBe(true);
    expect(normalizeItem(item("Programme Officer, P-3, Nairobi, Kenya", nairobi, "<p>Location: Kenya</p>"), feed)).toMatchObject({ countryCode: "KE", isRemote: null });
  });
  it("towns the audit found without a country are known duty stations", async () => {
    const { countryFromStoredPlace } = await import("@/lib/feeds/extract");
    expect(countryFromStoredPlace("", "Naqoura")).toBe("LB");
    expect(countryFromStoredPlace("", "Trieste")).toBe("IT");
    expect(countryFromStoredPlace("", "Nuwakot")).toBe("NP");
    expect(countryFromStoredPlace("", "KARSHI (Karshkadarya region)")).toBe("UZ");
    expect(countryFromStoredPlace("", "Wau")).toBe("SS");
    expect(countryFromStoredPlace("", "Multiple")).toBeNull();
  });
});

describe("6. languages: an asset or a language to learn is not required", () => {
  it("CERN: 'Spoken and written English, with a commitment to learn French.'", () => {
    expect(detectLanguageRequirements("Good communication and documentation skills.\nSpoken and written English, with a commitment to learn French.")).toEqual({ required: null, desirable: ["French"] });
    atAuditTime();
    expect(factsFromPage("RF and Microwave Engineer", "https://careers.cern/jobs/sy-rf-mks-2026-190-grap-2/", page("cern-fellow.html"))?.languages ?? null).toBeNull();
  });
  it("EEAS: 'knowledge of Spanish.' in a list that 'will be considered as strong assets.'", () => {
    const text = "have excellent drafting and communication skills in English and French (C1 and above);\nbe service-oriented and have strong prioritising skills;\nFurthermore:\nexperience of working in a team in multi-disciplinary and multi-cultural environment;\nexperience in working with or within other EU institutions;\na professional experience in a function of procurement, finance and contract helpdesk-support;\nknowledge of Spanish.\nwill be considered as strong assets.\nCONDITIONS OF RECRUITMENT AND EMPLOYMENT";
    const r = detectLanguageRequirements(text);
    expect(r.desirable).toEqual(["Spanish"]);
    expect(r.required ?? []).not.toContain("Spanish");
    atAuditTime();
    const f = factsFromPage("Procurement Officer", "https://www.eeas.europa.eu/eeas/procurement-officer-contract-agent-fgiv-eeas-headquarters-rmtso2-job-no-533240_en", page("eeas-headquarters.html"));
    expect(f?.languages ?? []).not.toContain("Spanish");
  });
  it("the other wordings, and what stays required", () => {
    const d = (t: string) => detectLanguageRequirements(t);
    expect(d("Fluency in English is required; willingness to learn French.")).toEqual({ required: null, desirable: ["French"] });
    expect(d("Knowledge of Arabic is a strong asset.")).toEqual({ required: null, desirable: ["Arabic"] });
    expect(d("Knowledge of Spanish is desirable.")).toEqual({ required: null, desirable: ["Spanish"] });
    expect(d("Working knowledge of French would be an advantage.")).toEqual({ required: null, desirable: ["French"] });
    expect(d("Desirable:\nKnowledge of Russian.")).toEqual({ required: null, desirable: ["Russian"] });
    expect(d("Fluency in English and French is required.")).toEqual({ required: ["French"], desirable: null });
    expect(d("Fluency in French is required, with a commitment to learn German.")).toEqual({ required: ["French"], desirable: ["German"] });
    expect(d("Languages:\nFluency in English and French.")).toEqual({ required: ["French"], desirable: null });
    expect(d("Essential:\nKnowledge of Spanish.\nDesirable:\nKnowledge of Portuguese.")).toEqual({ required: ["Spanish"], desirable: ["Portuguese"] });
  });
});

describe("7. a listing needs a link to the vacancy itself", () => {
  it("front pages, careers sections and search lists are not vacancy links", () => {
    for (const u of [
      "https://theglobalfund.wd1.myworkdayjobs.com/External",
      "https://jobs.enabel.be/go/All-vacancies/4648801/?q=&q2=&alertId=&locationsearch=&title=&department=&location=Tanzania&facility=",
      "https://www.iom.int/careers", "https://www.iom.int/iom-job-categories", "https://jobs.unicef.org/", "https://heart.jobs/",
      "https://www.unicef.org/careers/unicef-job-categories", "https://fhi.wd1.myworkdayjobs.com/FHI_360_External_Career_Portal",
      "https://careers.who.int/careersection/ex/jobsearch.ftl", "https://nato.taleo.net/careersection/2/jobsearch.ftl?lang-en",
      "https://fa-evlj-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001", "https://www.worldbank.org/en/about/careers", null,
    ]) expect(isVacancyLink(u), String(u)).toBe(false);
  });
  it("vacancy pages, forms and PDF vacancy notices (NATO) are", () => {
    for (const u of [
      "https://www.nato.int/content/dam/nato/vacancies/pdf/Nurse.pdf",
      "https://www.nato.int/content/dam/nato/vacancies/pdf/261891%20Staff%20Officer%20(2030%20Digitalisation%20-%20Cloud%20AI%20Architect).pdf",
      "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Kampala-Uganda/Driver_JR1",
      "https://careers.who.int/careersection/ex/jobdetail.ftl?job=2604422", "https://careers.un.org/jobSearchDescription/289558?language=en",
      "https://fa-evlj-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/24358", "https://www.afdb.org/en/vacancy/senior-case-management-officer-birm-99094",
      "https://procurement-notices.undp.org/view_negotiation.cfm?nego_id=52427", "https://www.savethechildren.net/careers/apply/details?jid=18421",
      "https://careers.cern/jobs/sy-rf-mks-2026-190-grap-2/", "https://forms.gle/abc123", "https://jobs.example.org/careers?id=77",
    ]) expect(isVacancyLink(u), u).toBe(true);
  });
  it("such a listing is taken down, whatever else it has", () => {
    const base = { title: "Advisor, Partnerships", apply_host: "theglobalfund.wd1.myworkdayjobs.com", description_html: null, deadline: "2026-12-30", settled: true };
    expect(notAVacancy({ ...base, apply_url: "https://theglobalfund.wd1.myworkdayjobs.com/External" })).toBe(REMOVED.link);
    expect(notAVacancy({ ...base, title: "Nurse", apply_host: "nato.int", apply_url: "https://www.nato.int/content/dam/nato/vacancies/pdf/Nurse.pdf", deadline: null })).toBeNull();
  });
});

describe("8. duplicates that differ only in how the link is written", () => {
  const row = (id: number, over: Partial<DedupeRow>): DedupeRow => ({ id, organization_id: 1, title: "Business Analyst", country_code: null, deadline: null, apply_url: null, source_host: "iaea.taleo.net", ...over });
  it("IAEA: http or https, 'lang', 'tz' and the order of parameters don't make two vacancies", () => {
    const a = "https://iaea.taleo.net/careersection/ex/jobdetail.ftl?job=2026/0453%20(010322)&tz=GMT%2B00%3A00&tzname=UTC";
    const b = "http://iaea.taleo.net/careersection/ex/jobdetail.ftl?lang=en&job=2026/0453%20(010322)";
    expect(linkKey(a)).toBe(linkKey(b));
    const d = findDuplicates([row(5420, { apply_url: a }), row(5286, { title: "Business Analyst (SG)(P3)", apply_url: b })]);
    expect([...d.keys()]).toEqual([5420]);
    expect(d.get(5420)).toBe(5286);
    // Another job number is another vacancy.
    expect(findDuplicates([row(1, { apply_url: a }), row(2, { title: "Business Analyst (SG)(P3)", apply_url: "http://iaea.taleo.net/careersection/ex/jobdetail.ftl?lang=en&job=2026/0491%20(007461)" })]).size).toBe(0);
    expect(linkKey("https://example.org/jobs/view?b=2&a=1&utm_source=x")).toBe(linkKey("http://www.example.org/jobs/view/?a=1&b=2"));
    expect(linkKey("https://example.org/jobs/view?job=1")).not.toBe(linkKey("https://example.org/jobs/view?job=2"));
  });
  it("NATO: the Taleo posting 261891 and the PDF notice named by the same number are one vacancy; the dated posting is kept", () => {
    const d = findDuplicates([
      row(5676, { title: "Staff Officer (2030 Digitalisation – Cloud Artificial Intelligence Architect)", country_code: "NO", deadline: "2027-01-17", apply_url: "http://nato.taleo.net/careersection/2/jobdetail.ftl?lang=en&job=261891", source_host: "nato.taleo.net" }),
      row(5677, { title: "Staff Officer (2030 Digitalisation – Cloud AI Architect)", apply_url: "https://www.nato.int/content/dam/nato/vacancies/pdf/261891%20Staff%20Officer%20(2030%20Digitalisation%20-%20Cloud%20AI%20Architect).pdf", source_host: "nato.int" }),
    ]);
    expect([...d]).toEqual([[5677, 5676]]);
    // A PDF without a number stays its own listing.
    expect(findDuplicates([row(1, { title: "Nurse", apply_url: "https://www.nato.int/content/dam/nato/vacancies/pdf/Nurse.pdf" }), row(2, { title: "Technician (Maritime)", apply_url: "https://www.nato.int/content/dam/nato/vacancies/pdf/Technician%20(Maritime),LB166.pdf" })]).size).toBe(0);
  });
});

describe("9. smaller findings", () => {
  it("'Staffing Exercise : undefined' is dropped from the text and from a stored description", () => {
    const text = "Level : G-6\nJob ID : 289558\nDuty Station : NEW YORK\nStaffing Exercise : undefined\nRecruitment Type : Temporary Opportunities";
    expect(withoutEmptyFields(text)).toBe("Level : G-6\nJob ID : 289558\nDuty Station : NEW YORK\n\nRecruitment Type : Temporary Opportunities");
    expect(stripEmptyFields("<p>Duty Station : NEW YORK</p><p>Staffing Exercise : undefined</p><p>Recruitment Type : Temporary Opportunities</p>")).toBe("<p>Duty Station : NEW YORK</p><p>Recruitment Type : Temporary Opportunities</p>");
    expect(stripEmptyFields("<p>Level : G-6<br>Staffing Exercise : undefined<br>Deadline : 12/16/2026</p>")).not.toMatch(/undefined/);
    expect(stripEmptyFields("<p>The variable is undefined in this context: null values are allowed.</p>")).toMatch(/undefined/);
    const j = normalizeItem(item("Finance and Budget Assistant", "https://careers.un.org/jobSearchDescription/289558?language=en", "<p>Level : G-6</p><p>Duty Station : NEW YORK</p><p>Staffing Exercise : undefined</p><p>Recruitment Type : Temporary Opportunities</p><p>Deadline : 12/16/2026 23:59:59 PM (New York time)</p>", { published: "2026-12-09T00:00:00Z" }), feed);
    expect(j.descriptionHtml).not.toMatch(/undefined/);
    expect(j.summary).not.toMatch(/undefined/);
    expect(j).toMatchObject({ grade: "G-6", city: "New York", deadline: "2026-12-16" });
  });
  it("a title written twice, and a title that starts with a colon", () => {
    expect(cleanTitle("Staff Officer Staff Officer (Operations Assessment Analyst)")).toBe("Staff Officer (Operations Assessment Analyst)");
    expect(cleanTitle(": EUAM RCA – CfC 2-2026 – Call for Contributions for the European Union Advisory Mission in the Central African Republic (EUAM RCA)")).toBe("EUAM RCA – CfC 2-2026 – Call for Contributions for the European Union Advisory Mission in the Central African Republic (EUAM RCA)");
    expect(cleanTitle("Monitoring and Evaluation Officer")).toBe("Monitoring and Evaluation Officer");
    expect(cleanTitle("Water and Sanitation and Hygiene Officer")).toBe("Water and Sanitation and Hygiene Officer");
  });
  it("contract types said in other words: UNESCO's 'Project Appointment', the IMF's term and contractual appointments", () => {
    expect(staffAppointment("Project Appointment", "")).toBe("Fixed-term");
    expect(staffAppointment(null, "This vacancy shall be filled by a 3-year Term appointment in accordance with the Fund’s new employment rules that took effect on May 1, 2015.")).toBe("Fixed-term");
    expect(staffAppointment(null, "This vacancy shall be filled by a 2-year Contractual appointment.")).toBe("Fixed-term");
    expect(staffAppointment(null, "Contractual Services Officer manages contractual matters.")).toBeNull();
    const unesco = "<p>JOB DETAILS</p><p>Type of contract :</p><p>Project Appointment</p><p>Level :</p><p>P-3</p><p>Duty Station :</p><p>New Delhi</p>";
    expect(normalizeItem(item("Project Liaison Officer", "https://careers.unesco.org/job/New-Delhi-Project-Liaison-Officer/1379846657/", unesco), feed)).toMatchObject({ jobType: "Fixed-term", grade: "P-3", city: "New Delhi" });
    // The words the list already knows still decide first.
    expect(normalizeItem(item("Programme Assistant", "https://careers.unesco.org/job/New-Delhi-Programme-Assistant/1379846658/", "<p>Type of contract :</p><p>Temporary appointment</p>"), feed).jobType).toBe("Temporary");
  });
  it("WFP: a grade at the end of a title part", () => {
    expect(detectGrade("IT Operations Assistant G5, Dushanbe", null)).toBe("G-5");
    expect(detectGrade("Management Services & Finance Assistant G4, Mongo, Chad", null)).toBe("G-4");
    expect(detectGrade("Investigations Officer P4", null)).toBe("P-4");
    expect(detectGrade("Communication Associate, SC6", null)).toBe("SC-6");
    expect(detectGrade("Communications Officer SC-8 | East Jerusalem, Palestine", null)).toBe("SC-8");
    expect(detectGrade("Aviation Officer NOA", null)).toBe("NO-A");
    expect(detectGrade("Storekeeper (G4) in TAJ", null)).toBe("G-4");
    // Not grades: groups of countries, a first word, a word that only ends like one.
    for (const t of ["Adviser to the G7", "Liaison Officer, P5 Coordination", "G5 Sahel Programme Officer", "Vitamin D2 Researcher", "Logistics Officer CST I Renk", "Head of Unit"]) expect(detectGrade(t, null), t).toBeNull();
  });
});
