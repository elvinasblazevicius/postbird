/**
 * The December 2026 accuracy audit (56 live vacancies compared with the employers' own pages) and
 * the two independent reviews of its fixes: one group of tests per finding, with the strings the
 * pages, the feeds and the reviewers' failing inputs carried. The pages in tests/fixtures/pages are
 * synthetic (see the README there): they reproduce a layout, not anyone's text.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { IMPORT_SETTINGS } from "@/config/import";
import { extractDeadline, findDate, notBeforePublished, numericOrderFor } from "@/lib/feeds/dates";
import {
  certainPlace, detectGrade, detectLanguageRequirements, headquartersFromLink, isPlaceText, ItemSkipped, normalizeGrade, normalizeItem,
  placeFromWorkdayUrl, staffAppointment, stripEmptyFields, tidiedPlace, unicefLinkPlace, withoutEmptyFields,
} from "@/lib/feeds/extract";
import { explicitPlace, factsFromPage, factsFromSystem, factsFromText, pageSaysClosed, taleoText, workdayApiUrl } from "@/lib/feeds/vacancy-page";
import { employerFromAccount, isStandingPoolTitle, languagesToDowngrade, notAVacancy, REMOVED } from "@/lib/feeds/tidy";
import { isVacancyLink } from "@/lib/feeds/employer-link";
import { findDuplicates, linkKey, type DedupeRow } from "@/lib/feeds/dedupe";
import { allowed, contactedHost, forgetRefusals, pageLiveness, refusalOf, refusedHosts, retryAfterOf, robotsFor, workdayAccount } from "@/lib/feeds/enrich";
import { cleanTitle } from "@/lib/feeds/title";
import type { RawItem } from "@/lib/feeds/parse";
import type { RobotsRules } from "@/lib/feeds/robots";

const page = (name: string) => readFileSync(path.join(__dirname, "fixtures/pages", name), "utf8");

/** The fixtures' dates are judged as of the audit (a closing date long past is not believed). */
function atAuditTime() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T12:00:00Z"));
  onTestFinished(() => { vi.useRealTimers(); });
}

const item = (title: string, link: string, body = "", extra: Partial<RawItem> = {}): RawItem =>
  ({ guid: null, title, links: [link], summaryHtml: null, contentHtml: body, published: null, updated: null, author: null, categories: [], sourceTitle: null, sourceUrl: null, ...extra });
const feed = { id: 1, name: "test", defaultOrganization: null, contentPolicy: "full" as const };
const skipped = (fn: () => unknown): string | null => { try { fn(); return null; } catch (e) { if (e instanceof ItemSkipped) return e.message; throw e; } };
const main = (said: string) => `<main><h1>Finance Officer</h1><p>${said}</p></main>`;

describe("1. a filled vacancy is closed even when its closing date is still ahead", () => {
  it("'Sorry, this position has been filled.' on the vacancy's page closes a dated listing", () => {
    expect(pageSaysClosed(page("filled-notice.html"), true)).toBe(true);
    expect(pageSaysClosed(page("filled-notice.html"))).toBe(true);
    expect(pageLiveness(page("filled-notice.html"), true)).toBe("stated");
    expect(pageLiveness(page("filled-notice.html"), false)).toBe("closed");
  });
  it("open vacancies' pages say nothing of the kind", () => {
    for (const name of ["apply-before-in-header.html", "label-then-value.html", "label-then-value-deadline.html", "label-then-value-no-place.html", "facts-at-the-end.html", "assets-list.html", "facts-with-colons.html"]) {
      expect(pageSaysClosed(page(name), true), name).toBe(false);
      expect(pageSaysClosed(page(name)), name).toBe(false);
    }
  });
  it("counts only whole sentences that say this vacancy is gone", () => {
    for (const said of [
      "Sorry, this position has been filled.",
      "This vacancy has been withdrawn.",
      "This job posting has been cancelled",
      "This vacancy is closed.",
      "This position is no longer accepting applications.",
      "We are no longer accepting applications for this position.",
      "We are no longer accepting applications.",
    ]) expect(pageSaysClosed(main(said), true), said).toBe(true);
  });
  it("the reviewers' four sentences close nothing", () => {
    for (const said of [
      "we are no longer accepting applications sent by e-mail",
      "The posting was closed and reopened with a new deadline",
      "The post was cancelled and is now re-advertised",
      "Applications for this position are closed to the general public",
    ]) {
      expect(pageSaysClosed(main(said), true), said).toBe(false);
      expect(pageLiveness(main(said), true), said).toBe("open");
    }
    // A page that also says the vacancy came back closes nothing, whatever else it says.
    expect(pageSaysClosed("<main><p>This vacancy has been withdrawn.</p><p>It was re-advertised on 12 December with a new deadline.</p></main>", true)).toBe(false);
    expect(pageSaysClosed("<main><p>This position has been filled.</p><p>The deadline has been extended.</p></main>", true)).toBe(false);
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
      "Applications for this vacancy are now closed.",
      "The position is no longer available.",
      "The job you are looking for is no longer available.",
      "The deadline for applications has passed for the first round; the second round is open.",
    ]) expect(pageSaysClosed(main(said), true), said).toBe(false);
  });
  it("keeps the wider wording for undated listings, but never a condition or a rule", () => {
    expect(pageSaysClosed("<main><p>Sorry, the job you are looking for is no longer available.</p></main>")).toBe(true);
    expect(pageSaysClosed("<main><p>Applications are reviewed on a rolling basis until the position is filled.</p></main>")).toBe(false);
    expect(pageSaysClosed("<main><p>The vacancy is closed to external candidates.</p></main>")).toBe(false);
    expect(pageSaysClosed("<main><p>We are no longer accepting applications sent by e-mail.</p></main>")).toBe(false);
    // Outside the page's main content it never counts.
    expect(pageSaysClosed("<nav>This position has been filled</nav><main><h1>Finance Officer</h1><p>Apply by sending your CV.</p></main>", true)).toBe(false);
  });
});

describe("2. closing dates the employer states", () => {
  it("'Closing Date: 21-Dec-2026' with 'Location' and 'Position Grade: PL5' (the African Development Bank's layout)", () => {
    atAuditTime();
    const f = factsFromPage("Senior Orchard Records Officer", "https://www.afdb.org/en/vacancy/senior-orchard-records-officer-99094", page("facts-with-colons.html"));
    expect(f).toMatchObject({ deadline: "2026-12-21", countryCode: "CI", city: "Abidjan", grade: "PL5" });
    expect(detectGrade("Senior Case Management Officer, BIRM", "PL5")).toBe("PL5");
    expect(normalizeGrade("PL5")).toBe("PL5");
    expect(normalizeGrade("PL-5")).toBe("PL5");
    expect(normalizeGrade("P4")).toBe("P-4");
  });
  it("CERN: 'Before 10/01/2027 at 23:59 (Geneva Time)' is 10 January, day first, on careers.cern only", () => {
    atAuditTime();
    expect(factsFromPage("Kite Mechanics Engineer", "https://careers.cern/jobs/ab-cd-efg-2026-190-grap/", page("apply-before-in-header.html"))?.deadline).toBe("2027-01-10");
    expect(factsFromPage("Kite Mechanics Engineer", "https://example.org/jobs/1", page("apply-before-in-header.html"))?.deadline ?? null).toBeNull();
  });
  it("UNHCR (Workday): 'Deadline for Applications' with the date on the next line, and the contract level", () => {
    atAuditTime();
    const data = JSON.parse(page("workday-fields.json")) as { jobPostingInfo: { jobDescription: string; endDate: string } };
    expect(data.jobPostingInfo.endDate).toBe("2026-12-15"); // the posting comes down the day after the stated deadline
    expect(factsFromSystem("workday", data)).toMatchObject({ deadline: "2026-12-14", countryCode: "IN", city: "New Delhi", grade: "LICA-6" });
    expect(extractDeadline("Deadline for Applications December 14, 2026 Hardship Level (not applicable for home-based) B Staff Member / Affiliate Type UNOPS LICA6 Target Start Date 2027-01-01")).toBe("2026-12-14");
    expect(factsFromText("Registration Desk Associate", "https://unhcr.wd3.myworkdayjobs.com/External/job/New-Delhi-India/Registration-Desk-Associate_JR000001", `<main>${data.jobPostingInfo.jobDescription}</main>`)).toMatchObject({ deadline: "2026-12-14", grade: "LICA-6" });
  });
  it("a label alone on its line takes a next line that is one date", () => {
    expect(extractDeadline("Closing date\n21-Dec-2026")).toBe("2026-12-21");
    expect(extractDeadline("Application deadline:\nMonday, 21 December 2026 (23:59 GMT)")).toBe("2026-12-21");
    expect(extractDeadline("Posting Start Date\n12-Dec-2026\nPosting End Date\n17-Dec-2026\nDuration\nJune 2028")).toBe("2026-12-17");
    expect(extractDeadline("Closing date: 21 December 2026")).toBe("2026-12-21");
  });
  it("review, high 1: the posting date under a row or a stack of labels is never the closing date", () => {
    // A header row "Posted | Closing date" with the values in the next row, as the page's text has it.
    expect(extractDeadline("Posted Closing date\n1 December 2026 31 December 2026")).toBeNull();
    expect(extractDeadline("Posted | Closing date\n1 December 2026 | 31 December 2026")).toBeNull();
    // The same on one line (a page's text flattened).
    expect(extractDeadline("Vacancy Posted Closing date 1 December 2026 31 December 2026 Apply now")).toBeNull();
    // Labels stacked, then the values stacked.
    expect(extractDeadline("Posted\nClosing date\n1 December 2026\n31 December 2026")).toBeNull();
    expect(extractDeadline("Closing date\n1 December 2026\n31 December 2026")).toBeNull();
    expect(extractDeadline("Posted\nClosing date\n1 December 2026")).toBeNull();
    // Two dates on the value line, or text beside the label.
    expect(extractDeadline("Closing date\n1 December 2026 – 31 December 2026")).toBeNull();
    expect(extractDeadline("Apply before the deadline\nPosted: 1 December 2026")).toBeNull();
    expect(extractDeadline("Deadline\nTarget Start Date\n2027-01-01")).toBeNull();
    // As an import: an item published five days ago that closes in a month is open, with no date rather than a wrong one.
    atAuditTime();
    const table = "<table><tr><th>Posted</th><th>Closing date</th></tr><tr><td>8 December 2026</td><td>12 January 2027</td></tr></table><p>The officer keeps the accounts.</p>";
    const j = normalizeItem(item("Finance Officer", "https://jobs.example.org/job/12345", table, { published: "2026-12-08T09:00:00Z" }), feed);
    expect(j.deadline).toBeNull();
  });
  it("review, high 1: no closing date before the day the vacancy was published", () => {
    expect(notBeforePublished("2026-12-01", new Date("2026-12-08T09:00:00Z"))).toBeNull();
    expect(notBeforePublished("2026-12-08", new Date("2026-12-08T09:00:00Z"))).toBe("2026-12-08");
    expect(notBeforePublished("2027-01-12", "2026-12-08")).toBe("2027-01-12");
    expect(notBeforePublished("2026-12-01", null)).toBe("2026-12-01");
    atAuditTime();
    // A feed item's own labelled closing date before its feed date is kept (second audit, high 2): the feed's
    // date moves when the item is edited, so it says nothing about which date is which; the item is closed.
    const early = normalizeItem(item("Finance Officer", "https://jobs.example.org/job/12346", "<p>Closing date: 5 December 2026</p>", { published: "2026-12-08T09:00:00Z" }), feed);
    expect(early.deadline).toBe("2026-12-05");
    const fine = normalizeItem(item("Finance Officer", "https://jobs.example.org/job/12347", "<p>Closing date: 12 January 2027</p>", { published: "2026-12-08T09:00:00Z" }), feed);
    expect(fine.deadline).toBe("2027-01-12");
  });
  it("numbers-only dates are read day first only on sites known to write them so", () => {
    expect(findDate("05/01/2027")).toBeNull();
    expect(findDate("05/01/2027", "dmy")).toBe("2027-01-05");
    expect(findDate("13/12/2026")).toBe("2026-12-13");
    expect(numericOrderFor("jobs.ebrd.com")).toBe("dmy");
    expect(numericOrderFor("careers.cern")).toBe("dmy");
    expect(numericOrderFor("jobs.unicef.org")).toBeUndefined();
    atAuditTime();
    const sf = "<main><p>Requisition ID</p><p>37226</p><p>Office City: London</p><p>Posting End Date: 05/01/2027</p></main>";
    expect(factsFromText("Harbour Logistics Planner", "https://jobs.ebrd.com/job/London-Harbour-Logistics-Planner/1456191433/", sf)?.deadline).toBe("2027-01-05");
    expect(factsFromText("Harbour Logistics Planner", "https://jobs.example.org/job/1456191433/", sf)?.deadline ?? null).toBeNull();
  });
});

describe("3. the recruitment account decides the employer, not the first words of the title", () => {
  const link = "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Bangui-Central-African-Republic/Global-Fund-Grant-Finance-Manager_JR54024-1";
  it("World Vision's 'Global Fund Grant Finance Manager' is World Vision's at import", () => {
    const j = normalizeItem(item("Global Fund Grant Finance Manager", link), feed);
    expect(j.organization?.name).toBe("World Vision");
    expect(j.title).toBe("Global Fund Grant Finance Manager");
  });
  it("a listing already filed under The Global Fund moves to World Vision and gets its title back", () => {
    expect(employerFromAccount("Grant Finance Manager", link, "The Global Fund", "Global Fund")).toEqual({ org: "World Vision", title: "Global Fund Grant Finance Manager" });
    expect(employerFromAccount("M&E Manager", "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Honiara-Solomon-Islands/M-E-Manager--Global-Fund_JR54071", "The Global Fund", "Global Fund")).toEqual({ org: "World Vision", title: "M&E Manager" });
  });
  it("review, low 12: only with that evidence; a feed's own employer or a label is not second-guessed", () => {
    // The address's title does not name the employer the listing is filed under: nothing moves.
    expect(employerFromAccount("Programme Officer", "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Kampala-Uganda/Programme-Officer_JR54100", "The Global Fund", "Global Fund")).toBeNull();
    expect(employerFromAccount("Advisor, Partnerships", "https://theglobalfund.wd1.myworkdayjobs.com/External/job/Geneva/Advisor--Partnerships_JR1234", "The Global Fund", "Global Fund")).toBeNull();
    expect(employerFromAccount("Programme Analyst", "https://estm.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/38468", "UNFPA", "UNFPA")).toBeNull();
    expect(employerFromAccount("Driver", "https://theirc.wd1.myworkdayjobs.com/en-US/External_Careers/job/Amman-Jordan/Driver_JR00006448", "Some Local NGO", null)).toBeNull();
    // The import keeps a feed's own employer whatever the account.
    const j = normalizeItem(item("Global Fund Grant Finance Manager", link), { ...feed, defaultOrganization: "The Global Fund" });
    expect(j.organization?.name).toBe("The Global Fund");
  });
});

describe("4. what is not a vacancy is not listed", () => {
  const live = { apply_host: "example.org", notice: false, deadline: "2026-12-28", settled: true };
  const now = new Date("2026-12-13T12:00:00Z");
  const job = "https://estm.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1009";
  it("a tender already listed is taken down by the tidy pass (the import's title rule never looked at existing listings)", () => {
    const title = "Invitation to submit offers for local consultancy services – EU4RIVERS";
    const url = "https://www.eeas.europa.eu/delegations/albania/invitation-submit-offers-local-consultancy-services-eu4rivers-1_en";
    expect(notAVacancy({ ...live, title, apply_url: url, apply_host: "eeas.europa.eu" }, now)).toBe(REMOVED.tender);
    expect(skipped(() => normalizeItem(item(title, url), feed))).toMatch(/tender/);
  });
  it("Inoreader's page-change notice is not imported, and taken down", () => {
    const body = "<p>Inoreader has detected a change in the selected text.</p><h1>Open competitions for permanent staff</h1><p>The table of competitions was updated.</p>";
    const url = "https://eu-careers.europa.eu/en/open-competition-permanent-staff#20261209-120312";
    expect(skipped(() => normalizeItem(item("Open competitions for permanent staff | EU Careers", url, body), { ...feed, defaultOrganization: "EPSO (EU institutions)" }))).toMatch(/web page changed/);
    expect(notAVacancy({ ...live, title: "Open competitions for permanent staff | EU Careers", apply_url: url, apply_host: "eu-careers.europa.eu", notice: true, deadline: null }, now)).toBe(REMOVED.notice);
    expect(skipped(() => normalizeItem(item("Finance Officer", "https://jobs.example.org/job/12345", "<p>Duty station: Geneva</p><p>We use Inoreader to follow the news.</p>"), feed))).toBeNull();
  });
  it("the American Heart Association (a US charity, outside the site's scope) is stopped by its website", () => {
    expect(skipped(() => normalizeItem(item("Program Manager, Stroke", "https://heart.jobs/jobs/12345-program-manager"), feed))).toMatch(/outside this site's scope/);
    expect(notAVacancy({ ...live, title: "Project Coordinator, National Field Advocacy", apply_url: "https://heart.jobs/", apply_host: "heart.jobs", deadline: null }, now)).toBe(REMOVED.scope);
    const board = "<p>Dallas (United States of America)</p><p>The association has an opening for a programme manager.</p><p>How to apply: <a href=\"https://heart.jobs/\">heart.jobs</a></p>";
    expect(skipped(() => normalizeItem(item("AHA Program Manager, Stroke", "https://unjobs.org/vacancies/1762950000000", board), feed))).toMatch(/outside this site's scope/);
  });
  it("a roster or pool is one only when the title says the listing is one", () => {
    for (const t of [
      "Global Roster – Child Protection Technical Advisor", "Roster-Cabin Safety Expert", "Expert Roster: Energy Access Consultants", "Roster: Water Engineers",
      "International Consultant Pool: Employee Relations, HR Investigations and ER People Team Training", "Part-Time Language Teachers (Chinese) – Candidate Pool",
      "Call for CVs: Immigration and Border Management Expert Roster", "Emergency Officer – CST 2 (Roster)",
      "National consultant for strengthening institutional and human capacity of the Parliament (SSA) – Roster Call", "Storekeeper Roster SC-5",
      "Global Internship Roster 2026", "Impact Assurance Advisor Consultant Roster", "Roster of Consultants – Asia-Pacific Hub", "WCARO – Youth, Peace, and Security (YPS) Consultant Roster",
      "Supply Chain Internship Roster 2026 – Supply Chain Management Unit (SCMU), Copenhagen, Denmark", "Data Analysts – Talent Pool",
    ]) expect(isStandingPoolTitle(t), t).toBe(true);
  });
  it("review, medium 7: a job about rosters or pools is a vacancy", () => {
    for (const t of [
      "Talent Pool Manager", "Roster Capacity Officer", "Talent Pipeline Manager", "Programme Officer, Roster of Experts Unit",
      "Human Resources Specialist, Talent Management", "Pool Maintenance Technician", "Database Administrator", "Roster Management Officer",
      "Deployment Roster Coordinator", "Rostering Assistant", "General Applications Developer", "Roster Officer – Geneva", "Head, Talent Pool Section",
    ]) {
      expect(isStandingPoolTitle(t), t).toBe(false);
      expect(notAVacancy({ ...live, title: t, apply_url: job, deadline: null }, now), t).toBeNull();
    }
  });
  it("a standing roster goes when it has no closing date, or a far one; a roster call with a near date stays", () => {
    expect(notAVacancy({ ...live, title: "Roster-Cabin Safety Expert", apply_url: job, deadline: "2028-01-01" }, now)).toBe(REMOVED.pool);
    expect(notAVacancy({ ...live, title: "Global Roster – Child Protection Technical Advisor", apply_url: job, deadline: null }, now)).toBe(REMOVED.pool);
    expect(notAVacancy({ ...live, title: "Global Internship Roster 2026", apply_url: job, deadline: "2027-01-04" }, now)).toBeNull();
    // Not yet: the employer's page hasn't been looked at, so a closing date may still be found.
    expect(notAVacancy({ ...live, title: "Storekeeper Roster SC-5", apply_url: job, deadline: null, settled: false }, now)).toBeNull();
  });
});

describe("5. duty stations", () => {
  const wd = (seg: string) => placeFromWorkdayUrl(`https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/${seg}/Associate-Director---Ledger-Operations_JR48814`);
  it("reads Workday's long country names in a vacancy address (World Vision in Kinshasa, WFP)", () => {
    expect(wd("Kinshasa-Congo-The-Democratic-Republic-Of-The")).toEqual({ countryCode: "CD", city: "Kinshasa", locationText: "Kinshasa, Democratic Republic of the Congo" });
    expect(wd("Kalemie-Congo-The-Dem-RepOf")).toMatchObject({ countryCode: "CD", city: "Kalemie" });
    expect(wd("Brazzaville-Congo-The-Republic-Of")).toMatchObject({ countryCode: "CG", city: "Brazzaville" });
    expect(wd("Renk-Sudan-Republic-of-South")).toMatchObject({ countryCode: "SS", city: "Renk" });
    expect(wd("Khartoum-Sudan-The-Republic-Of")).toMatchObject({ countryCode: "SD", city: "Khartoum" });
    expect(wd("Port-au-Prince-Haiti-The-Republic-Of")).toMatchObject({ countryCode: "HT", city: "Port-au-Prince" });
    expect(wd("Abuja-Nigeria-The-Federal-RepO")).toMatchObject({ countryCode: "NG", city: "Abuja" });
    expect(wd("Dar-es-Salaam-Tanzania-United-Republic-Of")).toMatchObject({ countryCode: "TZ", city: "Dar es Salaam" });
    expect(wd("Antananarivo-Madagascar-The-Democratic")).toMatchObject({ countryCode: "MG", city: "Antananarivo" });
    expect(wd("Bukavu-Democratic-Republic-of-the-Congo")).toMatchObject({ countryCode: "CD", city: "Bukavu" });
    expect(wd("Bangui-Central-African-Republic")).toMatchObject({ countryCode: "CF", city: "Bangui" });
    expect(wd("Cairo-Egypt-Republic-of")).toMatchObject({ countryCode: "EG", city: "Cairo" });
    expect(wd("Denver-CO-USA")).toMatchObject({ countryCode: "US", city: "Denver" });
    expect(wd("USA-Washington-DC")).toMatchObject({ countryCode: "US", city: "Washington DC" });
    for (const seg of ["Off-Site", "Global-Global", "Worldwide", "BRCR---Palong", "Cabo-Delgado", "Vision-Fund-Office-Aculco"]) expect(wd(seg), seg).toBeNull();
  });
  it("review, medium 9: a US state is never read as a country", () => {
    for (const seg of ["Atlanta-Georgia-United-States", "Atlanta-Georgia-USA", "Atlanta-Georgia", "Newark-New-Jersey-United-States", "Newark-New-Jersey", "Albuquerque-New-Mexico-USA", "Albuquerque-New-Mexico", "Georgia-Atlanta", "Mexico-Office-Geneva"]) expect(wd(seg), seg).toBeNull();
    // The country, where the town is one we know there.
    expect(wd("Tbilisi-Georgia")).toMatchObject({ countryCode: "GE", city: "Tbilisi" });
    expect(wd("Mexico-City-Mexico")).toMatchObject({ countryCode: "MX", city: "Mexico City" });
  });
  it("Workday's job data: a long country name with its code; 'Off Site' is no place in the United States", () => {
    atAuditTime();
    expect(factsFromSystem("workday", JSON.parse(page("workday-long-country.json")))).toMatchObject({ deadline: "2027-01-08", countryCode: "CD", city: "Kinshasa", locationText: "Kinshasa, Democratic Republic of the Congo" });
    expect(factsFromSystem("workday", JSON.parse(page("workday-end-date.json")))).toMatchObject({ deadline: "2026-12-17", countryCode: "JO", city: "Amman" });
    const paho = factsFromSystem("workday", { jobPostingInfo: { title: "Consultant", location: "Off Site", country: { descriptor: "United States" }, jobRequisitionLocation: { descriptor: "Off Site", country: { descriptor: "United States", alpha2Code: "US" } }, endDate: "2026-12-27", timeType: "Full time", jobDescription: "" } });
    expect(paho).toMatchObject({ deadline: "2026-12-27", countryCode: null, city: null, locationText: null });
  });
  it("owner's decision: an employer's own Workday address is asked, not Workday's shared one; the other path is kept behind its setting", () => {
    expect(IMPORT_SETTINGS.vacancyPages.workdaySharedAddress).toBe(false);
    const irc = "https://theirc.wd1.myworkdayjobs.com/en-US/External_Careers/job/Amman-Jordan/Survey-Support-Contractor_JR00006448";
    const own = "https://theirc.wd1.myworkdayjobs.com/wday/cxs/theirc/External_Careers/job/Amman-Jordan/Survey-Support-Contractor_JR00006448";
    expect(workdayApiUrl(irc)).toBe(own);
    expect(workdayApiUrl(irc, false)).toBe(own);
    expect(workdayApiUrl("https://imf.wd5.myworkdayjobs.com/IMF/job/USA-Washington-DC/Finance-Officer_26-R10119-2")).toBe("https://imf.wd5.myworkdayjobs.com/wday/cxs/imf/IMF/job/USA-Washington-DC/Finance-Officer_26-R10119-2");
    expect(workdayApiUrl(irc, true)).toBe("https://wd1.myworkdaysite.com/wday/cxs/theirc/External_Careers/job/Amman-Jordan/Survey-Support-Contractor_JR00006448");
    // An employer whose own links are on the shared address is read there, as before.
    expect(workdayApiUrl("https://wd3.myworkdaysite.com/recruiting/wfp/job_openings/job/Rome-Italy/Investigations-Officer-P4_JR129107")).toBe("https://wd3.myworkdaysite.com/wday/cxs/wfp/job_openings/job/Rome-Italy/Investigations-Officer-P4_JR129107");
    // Listings are queued by the website their facts are asked from: the employer's own address with the setting off.
    expect(contactedHost(irc, "theirc.wd1.myworkdayjobs.com")).toBe("theirc.wd1.myworkdayjobs.com");
    expect(contactedHost("https://jobs.smartrecruiters.com/OECD/744000159633919-auditeur-interne", "jobs.smartrecruiters.com")).toBe("api.smartrecruiters.com");
    expect(contactedHost("https://careers.cern/jobs/ab-cd-efg-2026-190-grap/", "careers.cern")).toBe("careers.cern");
    expect(workdayAccount(irc)).toBe("theirc/external_careers");
    expect(workdayAccount("https://careers.cern/jobs/ab-cd-efg-2026-190-grap/")).toBeNull();
  });
  it("label and value in separate elements: 'Duty Station(s)' / 'Wau' (UNOPS), 'Duty station' / 'Strasbourg' (Council of Europe)", () => {
    atAuditTime();
    expect(factsFromPage("Village Planning Senior Associate", "https://careers.unops.org/careersmarketplace/JobDetail/Village-Planning-Senior-Associate/4871", page("label-then-value.html"))).toMatchObject({ countryCode: "SS", city: "Wau", deadline: "2026-12-17" });
    expect(factsFromPage("Garden Tour Guide", "https://talents.coe.int/careersmarketplace/JobDetail/Garden-Tour-Guide/1690", page("label-then-value-deadline.html"))).toMatchObject({ countryCode: "FR", city: "Strasbourg", deadline: "2027-01-11" });
    // "Organisation-wide" is no place, and gets no headquarters default.
    expect(factsFromPage("Deputy Heads of Field Offices", "https://talents.coe.int/careersmarketplace/JobDetail/Deputy-Heads-of-Field-Offices/1562", page("label-then-value-no-place.html"))).toMatchObject({ countryCode: null, city: null, locationText: null, deadline: "2027-01-18" });
  });
  it("OSCE: 'Location: TAJ - OSCE Programme Office in Dushanbe, Dushanbe' at the end of a long page", () => {
    atAuditTime();
    expect(factsFromPage("Storekeeper (G4)", "https://vacancies.osce.org/jobs/storekeeper-g4-5196", page("facts-at-the-end.html"))).toMatchObject({ countryCode: "TJ", city: "Dushanbe", locationText: "Dushanbe, Tajikistan", deadline: "2026-12-30" });
  });
  it("EEAS: the place under its heading on the page; and an address that says headquarters, at import and in tidy alike", () => {
    atAuditTime();
    const url = "https://www.eeas.europa.eu/eeas/stationery-buyer-contract-agent-fgiv-eeas-headquarters-rmtso2-job-no-000001_en";
    expect(factsFromPage("Stationery Buyer", url, page("assets-list.html"))).toMatchObject({ countryCode: "BE", city: "Brussels", deadline: "2026-12-21" });
    expect(headquartersFromLink(url)).toEqual({ city: "Brussels", country: "BE" });
    expect(headquartersFromLink("https://www.eeas.europa.eu/eeas/policy-officer-fgiv-eeas-headquaters-polafrica2-job-no-345529_en")).toEqual({ city: "Brussels", country: "BE" });
    expect(headquartersFromLink("https://www.eeas.europa.eu/delegations/kenya/vacancy-announcement-post-human-resources-officer_en")).toBeNull();
    expect(headquartersFromLink("https://www.afdb.org/en/vacancy/senior-orchard-records-officer-99094")).toBeNull();
    expect(normalizeItem(item("Stationery Buyer", url), feed)).toMatchObject({ countryCode: "BE", city: "Brussels", locationText: "Brussels, Belgium" });
    // A place the feed states wins over the address.
    expect(normalizeItem(item("Stationery Buyer", url, "<p>Location: Nairobi, Kenya</p>"), feed)).toMatchObject({ countryCode: "KE", city: "Nairobi" });
  });
  it("a place label's value counts only when it is certain", () => {
    expect(explicitPlace("About us\nLocation: TAJ - OSCE Programme Office in Dushanbe, Dushanbe\nIssue Date: Dec 9, 2026")).toMatchObject({ countryCode: "TJ", city: "Dushanbe" });
    expect(explicitPlace("PLACE and DATE OF EMPLOYMENT\nEEAS Headquarters, Brussels, Belgium\nPost available: immediately")).toMatchObject({ countryCode: "BE", city: "Brussels" });
    expect(explicitPlace("Duty station\nOrganisation-wide\nGrade\nA1/A2")).toBeNull();
    expect(explicitPlace("Location\nApply now\nShare this job")).toBeNull();
    expect(explicitPlace("Location: Kenya, Uganda and Tanzania")).toBeNull();
    expect(explicitPlace("Duty Station: Business Analysis Team, SGIS")).toBeNull();
  });
  it("review, medium 10: a town several countries share, or a name inside a longer one, names no country", () => {
    for (const text of ["Duty station: San José del Guaviare", "Duty station: Tripoli", "Duty station: Santiago", "Duty station: Valencia", "Location\nNiger Delta", "Location: Niger Delta", "Location\nThe post is based in Geneva for the first year and may move"]) expect(explicitPlace(text), text).toBeNull();
    expect(certainPlace("San José del Guaviare")).toBeNull();
    expect(certainPlace("Niger Delta")).toBeNull();
    expect(certainPlace("Tripoli")).toBeNull();
    // With its country, or a town only one country has, it is certain.
    expect(certainPlace("San José del Guaviare, Colombia")).toEqual({ countryCode: "CO", city: null });
    expect(certainPlace("Santiago, Chile")).toEqual({ countryCode: "CL", city: "Santiago" });
    expect(certainPlace("Tripoli, Lebanon")).toEqual({ countryCode: "LB", city: "Tripoli" });
    expect(certainPlace("Niger Delta, Nigeria")).toEqual({ countryCode: "NG", city: null });
    expect(certainPlace("Naqoura")).toEqual({ countryCode: "LB", city: "Naqoura" });
    expect(certainPlace("KARSHI (Karshkadarya region)")).toEqual({ countryCode: "UZ", city: "Karshi" });
    expect(certainPlace("Paris, United States")).toBeNull();
    // At import: the label keeps the place's own words, with no country guessed from part of them.
    const j = normalizeItem(item("Field Officer", "https://jobs.example.org/job/2001", "<p>Duty station: San José del Guaviare</p>"), feed);
    expect(j).toMatchObject({ countryCode: null, city: null, locationText: "San José del Guaviare" });
    const next = normalizeItem(item("Field Officer", "https://jobs.example.org/job/2002", "<p>Location</p><p>Niger Delta</p>"), feed);
    expect(next).toMatchObject({ countryCode: null, locationText: null });
  });
  it("'Off Site', 'Multiple Duty Station' and a unit's name are not places", () => {
    for (const v of ["Off Site", "Multiple Duty Station, Multiple Duty Station", "Multiple Duty StationDuration", "Various Locations, Various Locations", "Organisation-wide", "As indicated in Annex 1", "Business Analysis Team, SGIS", "General Legal Section, OLA", "Network and Telecommunications Unit, MTIT"]) expect(isPlaceText(v), v).toBe(false);
    for (const v of ["Naqoura", "Wau", "TAJ - OSCE Programme Office in Dushanbe, Dushanbe", "Nairobi, Kenya", "Home Working, Indonesia", "Western Division, Fiji", "Various locations, Kenya"]) expect(isPlaceText(v), v).toBe(true);
    const j = normalizeItem(item("SECONDMENT HR Generalist", "https://209400.jobs2web.com/job/Multiple-Duty-Station-SECONDMENT-HR-Generalist/1458100300/", "<p>Location: Multiple Duty Station, Multiple Duty Station</p><p>VACANCY NOTICE 1951</p>"), feed);
    expect(j).toMatchObject({ countryCode: null, city: null, locationText: null });
  });
  it("review, high 2: the placeholder word goes, the country stays; the import and tidy write the same", () => {
    expect(tidiedPlace({ city: null, location_text: "Various locations, Kenya", country_code: "KE" })).toEqual({ city: null, location_text: "Kenya", country_code: "KE", emptied: false });
    expect(tidiedPlace({ city: null, location_text: "Multiple locations, Ethiopia", country_code: "ET" })).toMatchObject({ location_text: "Ethiopia", country_code: "ET" });
    expect(tidiedPlace({ city: null, location_text: "Unavailable, India", country_code: "IN" })).toMatchObject({ location_text: "India", country_code: "IN" });
    // A unit's name goes; the country it came with stays.
    expect(tidiedPlace({ city: null, location_text: "Business Analysis Team, SGIS", country_code: "AT" })).toEqual({ city: null, location_text: null, country_code: "AT", emptied: false });
    // Only a placeholder with no country in it takes the country along.
    expect(tidiedPlace({ city: "Off Site", location_text: "Off Site", country_code: "US" })).toEqual({ city: null, location_text: null, country_code: null, emptied: true });
    expect(tidiedPlace({ city: null, location_text: "Multiple Duty Station, Multiple Duty Station", country_code: null })).toMatchObject({ location_text: null, country_code: null });
    // Real places are left alone.
    for (const p of [{ city: "Nairobi", location_text: "Nairobi, Kenya", country_code: "KE" }, { city: null, location_text: "Kenya", country_code: "KE" }, { city: null, location_text: null, country_code: "KE" }, { city: null, location_text: "Home Working, Indonesia", country_code: "ID" }]) expect(tidiedPlace(p), JSON.stringify(p)).toBeNull();
    // What the import writes for the same feed text is what tidy leaves alone.
    for (const [label, country, text] of [["Various locations, Kenya", "KE", "Kenya"], ["Multiple locations, Ethiopia", "ET", "Ethiopia"], ["Unavailable, India", "IN", "India"]] as const) {
      const j = normalizeItem(item("Field Officer", "https://jobs.example.org/job/3001", `<p>Location: ${label}</p>`), feed);
      expect(j, label).toMatchObject({ countryCode: country, city: null, locationText: text });
      expect(tidiedPlace({ city: j.city, location_text: j.locationText, country_code: j.countryCode }), label).toBeNull();
    }
  });
  it("IAEA (Taleo): the unit 'SGIS-Business Analysis Team' is not read as 'Country-City'", () => {
    const html = (parts: string[]) => `<input type="hidden" id="initialHistory" value="${parts.join("!|!")}" />`;
    const fields = ["Business Analyst(P3)", "2026/0453 (010322)", "SGIS-Business Analysis Team", "2026-12-03, 9:38:26 AM", "2026-12-30, 11:59:00 PM", "P-3"];
    expect(taleoText(html(fields))).not.toMatch(/Business Analysis Team/);
    expect(taleoText(html(fields))).toMatch(/Grade: P-3/);
    expect(taleoText(html(["Economist", "Italy-Rome", "13/Nov/2026", "04/Dec/2026, 11:59:00 PM", "P-3"]))).toMatch(/Duty station: Rome, Italy/);
  });
  it("UNICEF: remote work for Addis Ababa posted by New York is remote, not in the United States", () => {
    const url = "https://jobs.unicef.org/jobs/consultant-for-2027-africa-strategy-workplan-unicef-global-programme-division-gpd-economic-social-policy-addis-ababa-ethiopia-2-months-remote-597524-united-states-new-york";
    expect(unicefLinkPlace(url)).toEqual({ remote: true, conflict: true, officeCountries: ["US"] });
    const j = normalizeItem(item("Africa Strategy Workplan Consultant", url, "<p>Location: United States</p><p>Drafts the 2027 workplan.</p>"), feed);
    expect(j).toMatchObject({ isRemote: true, countryCode: null, city: null, locationText: null });
    const nairobi = "https://jobs.unicef.org/jobs/programme-officer-p-3-nairobi-kenya-597001-kenya-nairobi";
    expect(unicefLinkPlace(nairobi)).toMatchObject({ remote: false, conflict: false });
    expect(normalizeItem(item("Programme Officer, P-3, Nairobi, Kenya", nairobi, "<p>Location: Kenya</p>"), feed)).toMatchObject({ countryCode: "KE", isRemote: null });
    expect(unicefLinkPlace("https://jobs.unicef.org/jobs/consultant-data-analysis-home-based-3-months-597003-switzerland-geneva")?.remote).toBe(true);
    expect(unicefLinkPlace("https://jobs.unicef.org/jobs/consultant-data-analysis-remote-11-months-597004-switzerland-geneva")?.remote).toBe(true);
  });
  it("review, low 14: 'remote' inside a role is not a way of working", () => {
    for (const u of [
      "https://jobs.unicef.org/jobs/consultant-remote-monitoring-of-cash-transfers-kabul-afghanistan-597005-afghanistan-kabul",
      "https://jobs.unicef.org/jobs/remote-monitoring-officer-597006-kenya-nairobi",
      "https://jobs.unicef.org/jobs/remote-sensing-specialist-p-3-597002-kenya-nairobi",
      "https://jobs.unicef.org/jobs/wash-officer-remote-areas-programme-597007-nepal-kathmandu",
    ]) expect(unicefLinkPlace(u)?.remote, u).toBe(false);
    for (const t of ["Remote Monitoring Officer", "Remote Sensing Specialist", "WASH Officer, Remote Areas Programme", "Remotely Piloted Aircraft Operator"]) {
      expect(normalizeItem(item(t, "https://jobs.example.org/job/4001", "<p>Location: Nairobi, Kenya</p>"), feed).isRemote, t).toBeNull();
    }
    expect(normalizeItem(item("Data Analyst (Remote)", "https://jobs.example.org/job/4002"), feed).isRemote).toBe(true);
    expect(normalizeItem(item("Editor, home-based", "https://jobs.example.org/job/4003"), feed).isRemote).toBe(true);
  });
});

describe("review, low 12: the import fills a place by the rules tidy uses, so neither undoes the other", () => {
  it("a certain labelled place settles the country", () => {
    expect(normalizeItem(item("Project Manager, Digitalization of Land Services", "https://jobs.example.org/job/6001", "<p>Location: Port of Spain, Trinidad and Tobago</p>"), feed)).toMatchObject({ countryCode: "TT", city: "Port of Spain" });
    expect(normalizeItem(item("Ecosystem Lead – Jobtech Alliance (based in Kenya or Nigeria)", "https://jobs.example.org/job/6002", "<p>Location: Nairobi</p>"), feed)).toMatchObject({ countryCode: "KE", city: "Nairobi" });
  });
  it("a country and no town: the town the title names, or the one in the Workday address; never a placeholder", () => {
    expect(normalizeItem(item("IT Operations Assistant G5, Dushanbe", "https://wd3.myworkdaysite.com/recruiting/wfp/job_openings/job/Dushanbe-Tajikistan-Republic-Of/IT-Operations-Assistant-G5---Dushanbe_JR128823-2"), feed)).toMatchObject({ countryCode: "TJ", city: "Dushanbe" });
    expect(normalizeItem(item("Community Facilitator", "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Kralanh/Community-Facilitator_JR53869", "<p>Country: Cambodia</p>"), feed)).toMatchObject({ countryCode: "KH", city: "Kralanh" });
    expect(normalizeItem(item("Climate and Health Consultant", "https://paho.wd5.myworkdayjobs.com/pahocareers/job/Off-Site/PAHO-Consultant---Climate-and-Health_Req-06211", "<p>Location: Off Site</p><p>Country: United States</p>"), feed)).toMatchObject({ countryCode: "US", city: null, locationText: "United States" });
  });
  it("an organization on one site: a listing with no place is there, unless it is remote", () => {
    expect(normalizeItem(item("Kite Mechanics Engineer", "https://careers.cern/jobs/ab-cd-efg-2026-190-grap/"), feed)).toMatchObject({ countryCode: "CH", city: "Geneva", locationText: null });
    expect(normalizeItem(item("Kite Mechanics Engineer (remote)", "https://careers.cern/jobs/ab-cd-efg-2026-191-grap/"), feed)).toMatchObject({ countryCode: null, city: null, isRemote: true });
  });
});

describe("6. languages: an asset or a language to learn is not required", () => {
  const d = (t: string) => detectLanguageRequirements(t);
  it("CERN: 'Spoken and written English, with a commitment to learn French.'", () => {
    expect(d("Good communication and documentation skills.\nSpoken and written English, with a commitment to learn French.")).toEqual({ required: null, desirable: ["French"] });
    atAuditTime();
    expect(factsFromPage("Kite Mechanics Engineer", "https://careers.cern/jobs/ab-cd-efg-2026-190-grap/", page("apply-before-in-header.html"))?.languages ?? null).toBeNull();
  });
  it("EEAS: 'knowledge of Spanish.' in a list that 'will be considered as strong assets.'", () => {
    const text = "have excellent drafting and communication skills in English and French (C1 and above);\nbe service-oriented and have strong prioritising skills;\nFurthermore:\nexperience of working in a team in a multi-cultural environment;\nexperience in working with a store catalogue;\nknowledge of Spanish.\nwill be considered as strong assets.\nCONDITIONS OF RECRUITMENT AND EMPLOYMENT";
    expect(d(text).desirable).toEqual(["Spanish"]);
    expect(d(text).required ?? []).not.toContain("Spanish");
    atAuditTime();
    const f = factsFromPage("Stationery Buyer", "https://www.eeas.europa.eu/eeas/stationery-buyer-contract-agent-fgiv-eeas-headquarters-rmtso2-job-no-000001_en", page("assets-list.html"));
    expect(f?.languages ?? []).not.toContain("Spanish");
  });
  it("review, medium 5: 'to learn' touches only the language that follows it", () => {
    expect(d("Fluency in French and willingness to learn English are required")).toEqual({ required: ["French"], desirable: null });
    expect(d("Fluency in English and French, with a willingness to learn other languages, is required")).toEqual({ required: ["French"], desirable: null });
    expect(d("Fluency in French is required, with a commitment to learn German.")).toEqual({ required: ["French"], desirable: ["German"] });
    expect(d("Fluency in Spanish is required; interest in learning Portuguese.")).toEqual({ required: ["Spanish"], desirable: ["Portuguese"] });
    expect(d("Fluency in English, with a commitment to learn French or German.")).toEqual({ required: null, desirable: ["French", "German"] });
    // Tidy moves a stored "required" language only when the advert says so of that language, and no text of the listing requires it.
    expect(languagesToDowngrade(["French"], ["Fluency in French and willingness to learn English are required"])).toEqual([]);
    expect(languagesToDowngrade(["French"], ["Fluency in English and French, with a willingness to learn other languages, is required"])).toEqual([]);
    expect(languagesToDowngrade(["French"], ["Spoken and written English, with a commitment to learn French."])).toEqual(["French"]);
    expect(languagesToDowngrade(["French"], ["Spoken and written English, with a commitment to learn French.", "Fluency in French is required."])).toEqual([]);
    expect(languagesToDowngrade(["French"], ["The post is in Geneva."])).toEqual([]);
    expect(languagesToDowngrade(["Arabic", "French"], ["Knowledge of Arabic is a strong asset. Fluency in French is required."])).toEqual(["Arabic"]);
  });
  it("the other wordings, and what stays required", () => {
    expect(d("Fluency in English is required; willingness to learn French.")).toEqual({ required: null, desirable: ["French"] });
    expect(d("Knowledge of Arabic is a strong asset.")).toEqual({ required: null, desirable: ["Arabic"] });
    expect(d("Knowledge of Spanish is desirable.")).toEqual({ required: null, desirable: ["Spanish"] });
    expect(d("Working knowledge of French would be an advantage.")).toEqual({ required: null, desirable: ["French"] });
    expect(d("Fluency in English and French is required.")).toEqual({ required: ["French"], desirable: null });
    expect(d("Languages:\nFluency in English and French.")).toEqual({ required: ["French"], desirable: null });
    // A heading above is not read: what stands under it is not certain, so it stays required.
    expect(d("Desirable:\nKnowledge of Russian.")).toEqual({ required: ["Russian"], desirable: null });
    expect(d("Knowledge of French.\nIs willing to learn Spanish on the job.")).toEqual({ required: ["French"], desirable: ["Spanish"] });
  });
});

describe("7. a listing is taken down for its link only when the link is plainly a careers home page", () => {
  it("front pages, bare careers sections and a recruitment system's own list pages", () => {
    for (const u of [
      "https://theglobalfund.wd1.myworkdayjobs.com/External", "https://theglobalfund.wd1.myworkdayjobs.com/en-US/External/",
      "https://fhi.wd1.myworkdayjobs.com/FHI_360_External_Career_Portal", "https://wd3.myworkdaysite.com/recruiting/wfp/job_openings",
      "https://jobs.enabel.be/go/All-vacancies/4648801/?q=&q2=&alertId=&locationsearch=&title=&department=&location=Tanzania&facility=",
      "https://www.iom.int/careers", "https://www.iom.int/iom-job-categories", "https://jobs.unicef.org/", "https://heart.jobs/",
      "https://www.unicef.org/careers/unicef-job-categories", "https://www.worldbank.org/en/about/careers", "https://www.unesco.org/en/careers",
      "https://careers.who.int/careersection/ex/jobsearch.ftl", "https://nato.taleo.net/careersection/2/jobsearch.ftl?lang-en",
      "http://jobs.fao.org/careersection/careersection/common/search/jobsearch.ftl?lang=en&portal=8105120163&searchtype=3&f=null&s=1%7CD&a=null",
      "https://fa-evlj-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001", "https://example.org/jobs", "https://example.org/vacancies/", null,
    ]) expect(isVacancyLink(u), String(u)).toBe(false);
  });
  it("review, medium 4: the shapes that were wrongly rejected are vacancy links", () => {
    for (const u of [
      "https://boards.example.org/careers?gh_jid=4567890",
      "https://career5.successfactors.eu/career?company=example&career_ns=job_listing&career_job_req_id=12345",
      "https://example.org/?p=123", "https://example.org/careers?vacancy_id=77", "https://example.org/jobs?requisitionId=9912",
      "https://example.org/careers#/job/123", "https://example.org/careers/#!/vacancy/finance-officer",
      "https://unhcr.wd3.myworkdayjobs.com/en-US/External/details/Protection-Associate_JR2669670-1",
      "https://unhcr.wd3.myworkdayjobs.com/External/details/Protection-Associate_JR2669670-1?q=protection",
      "https://example.org/careers?id=77", "https://example.org/opportunities/finance-officer",
    ]) expect(isVacancyLink(u), u).toBe(true);
  });
  it("real application links of the recruitment systems the site lists from are vacancy links", () => {
    for (const u of [
      "https://careers.un.org/jobSearchDescription/289558?language=en",                                                       // UN Careers
      "https://estm.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/38513",                                // Oracle (UNDP)
      "https://fa-evlj-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/24358/?keyword=data&mode=location", // Oracle (IOM)
      "https://theirc.wd1.myworkdayjobs.com/en-US/External_Careers/job/Amman-Jordan/MEAL-Support-Service-Contractor_JR00006448", // Workday
      "https://wd3.myworkdaysite.com/recruiting/wfp/job_openings/job/Abuja-Nigeria-The-Federal-RepO/Partnerships-Officer--NOA--Abuja_JR129158", // Workday, shared address
      "https://paho.wd5.myworkdayjobs.com/pahocareers/job/Off-Site/PAHO-Consultant---Climate-Change-and-Health_Req-06211",
      "http://careers.who.int/careersection/ex/jobdetail.ftl?lang=en&job=2604839",                                             // Taleo
      "https://iaea.taleo.net/careersection/ex/jobdetail.ftl?job=2026/0453%20(010322)&tz=GMT%2B00%3A00&tzname=UTC",
      "https://careers.unops.org/careersmarketplace/JobDetail/Communications-Officer/5530",                                    // careers marketplace
      "https://talents.coe.int/careersmarketplace/JobDetail/Visitors-Guide/1690",
      "https://vacancies.osce.org/jobs/storekeeper-g4-5196",
      "https://jobs.ebrd.com/job/London-Technology-Director-Banking%2C-Finance-&-HR/1456191433/",                              // SuccessFactors
      "https://careers.unesco.org/job/New-Delhi-Programme-Assistant/1379846657/",
      "https://209400.jobs2web.com/job/Multiple-Duty-Station-SECONDMENT-HR-Generalist/1458100300/",
      "https://jobs.ilo.org/job/Senior-Administrative-and-Finance-Assistant/13545-en_GB",
      "https://jobs.unicef.org/jobs/programme-officer-p-3-nairobi-kenya-597001-kenya-nairobi",                                 // PageUp
      "https://jobs.jobvite.com/prosperglobal/job/oP86Afwn",                                                                   // Jobvite
      "https://apply.workable.com/ciff/j/1A2B3C4D5E/",                                                                         // Workable
      "https://jobs.smartrecruiters.com/OECD/744000159633919-auditeur-interne",                                                // SmartRecruiters
      "https://worldbankgroup.csod.com/ux/ats/careersite/1/home/requisition/39748?c=worldbankgroup",                           // Cornerstone
      "https://app.unv.org/opportunities/1791234567890123",                                                                    // UNV
      "https://www.savethechildren.net/careers/apply/details?jid=18421",
      "https://procurement-notices.undp.org/view_negotiation.cfm?nego_id=52427",
      "https://www.eeas.europa.eu/eeas/procurement-officer-contract-agent-fgiv-eeas-headquarters-rmtso2-job-no-533240_en",
      "https://www.afdb.org/en/vacancy/senior-case-management-officer-birm-99094",
      "https://careers.cern/jobs/sy-rf-mks-2026-190-grap-2/",
      "https://www.europol.europa.eu/work-with-us/careers/open-vacancies/vacancy/1102",
      "https://microsite.frontex.europa.eu/en/recruitments/RCT-2026-00080",
      "https://erecruitment.eib.org/psc/hr/EIBJOBS/CAREERS/c/HRS_HRAM_FL.HRS_CG_SEARCH_FL.GBL?Page=HRS_APP_JBPST_FL&JobOpeningId=111820",
      "https://jobs.esa.int/job/Noordwijk-Systems-Engineer/1234567801/",
      "https://job.ifad.org/psc/IFHRPRDE/CAREERS/JOBS/c/HRS_HRAM.HRS_APP_SCHJOB.GBL?Page=HRS_APP_JBPST&JobOpeningId=30125",
      "https://emea3.recruitmentplatform.com/syndicated/lay/jsoutputinitrapido.cfm?ID=PJYFK026203F3VBQB7V8N8MSO&nPostingID=41550&mask=newext",
      "https://www.nato.int/content/dam/nato/vacancies/pdf/Nurse.pdf",                                                         // a PDF notice is the vacancy
      "https://www.nato.int/content/dam/nato/vacancies/pdf/261891%20Staff%20Officer%20(2030%20Digitalisation%20-%20Cloud%20AI%20Architect).pdf",
      "https://forms.gle/abc123",
    ]) expect(isVacancyLink(u), u).toBe(true);
  });
  it("such a listing is taken down, whatever else it has; a PDF notice stays", () => {
    const base = { title: "Advisor, Partnerships", apply_host: "theglobalfund.wd1.myworkdayjobs.com", notice: false, deadline: "2026-12-30", settled: true };
    expect(notAVacancy({ ...base, apply_url: "https://theglobalfund.wd1.myworkdayjobs.com/External" })).toBe(REMOVED.link);
    expect(notAVacancy({ ...base, title: "Nurse", apply_host: "nato.int", apply_url: "https://www.nato.int/content/dam/nato/vacancies/pdf/Nurse.pdf", deadline: null })).toBeNull();
    expect(notAVacancy({ ...base, apply_host: "boards.example.org", apply_url: "https://boards.example.org/careers?gh_jid=4567890" })).toBeNull();
  });
});

describe("8. duplicates that differ only in how the link is written", () => {
  const row = (id: number, over: Partial<DedupeRow>): DedupeRow => ({ id, organization_id: 1, title: "Business Analyst", country_code: null, deadline: null, apply_url: null, source_host: "iaea.taleo.net", ...over });
  it("IAEA: http or https, 'lang', 'tz' and the order of parameters don't make two vacancies", () => {
    const a = "https://iaea.taleo.net/careersection/ex/jobdetail.ftl?job=2026/0453%20(010322)&tz=GMT%2B00%3A00&tzname=UTC";
    const b = "http://iaea.taleo.net/careersection/ex/jobdetail.ftl?lang=en&job=2026/0453%20(010322)";
    expect(linkKey(a)).toBe(linkKey(b));
    const d = findDuplicates([row(5420, { apply_url: a }), row(5286, { title: "Business Analyst (SG)(P3)", apply_url: b })]);
    expect([...d]).toEqual([[5420, 5286]]);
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
    expect(findDuplicates([row(1, { title: "Nurse", apply_url: "https://www.nato.int/content/dam/nato/vacancies/pdf/Nurse.pdf" }), row(2, { title: "Technician (Maritime)", apply_url: "https://www.nato.int/content/dam/nato/vacancies/pdf/Technician%20(Maritime),LB166.pdf" })]).size).toBe(0);
  });
  it("review, medium 11: two PDF notices issued the same day with different vacancy numbers stay two", () => {
    const pdf = (name: string) => `https://www.example.org/vacancies/pdf/${encodeURIComponent(name)}.pdf`;
    expect(findDuplicates([
      row(1, { title: "20261201 VN 2026-14 Finance Officer", apply_url: pdf("20261201 VN 2026-14 Finance Officer"), source_host: "example.org" }),
      row(2, { title: "20261201 VN 2026-15 Human Resources Officer", apply_url: pdf("20261201 VN 2026-15 Human Resources Officer"), source_host: "example.org" }),
    ]).size).toBe(0);
    // The same number in two file names, and titles that carry different numbers of their own: still two.
    expect(findDuplicates([
      row(1, { title: "VN 2026-14 Finance Officer", apply_url: pdf("261891 VN 2026-14 Finance Officer"), source_host: "example.org" }),
      row(2, { title: "VN 2026-15 Human Resources Officer", apply_url: pdf("261891 VN 2026-15 Human Resources Officer"), source_host: "example.org" }),
    ]).size).toBe(0);
  });
});

describe("review, medium 8: a website that refuses is left alone", () => {
  afterEach(() => { vi.unstubAllGlobals(); forgetRefusals(); });
  const answer = (status: number, body = "", headers: Record<string, string> = {}) => new Response(body, { status, headers });
  it("reads a refusal and the wait it names", () => {
    expect(refusalOf(403, null)).toBe("HTTP 403");
    expect(refusalOf(429, "120")).toBe("HTTP 429, retry after 120 s");
    expect(refusalOf(503, "30")).toBe("HTTP 503, retry after 30 s");
    expect(refusalOf(503, null)).toBeNull();
    expect(refusalOf(404, null)).toBeNull();
    expect(refusalOf(200, null)).toBeNull();
    expect(retryAfterOf("Wed, 21 Oct 2026 07:28:00 GMT", Date.parse("2026-10-21T07:27:00Z"))).toBe("retry after 60 s");
    expect(retryAfterOf(null)).toBeNull();
  });
  it("a 403 challenge on robots.txt is 'not now', not 'no rules', and the website gets no further request in the run", async () => {
    forgetRefusals();
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { calls.push(String(url)); return answer(403, "<html><title>Just a moment...</title></html>"); });
    const cache = new Map<string, RobotsRules>();
    expect(await robotsFor("www.afdb.org", cache)).toBe("unreachable");
    expect(refusedHosts().get("www.afdb.org")).toBe("HTTP 403");
    expect(await allowed("https://www.afdb.org/en/vacancy/senior-orchard-records-officer-99094", cache)).toBe(false);
    // Asked once: no second try for robots.txt, and with a fresh cache (the next step of the same run) no request at all.
    expect(await robotsFor("www.afdb.org", new Map())).toBe("unreachable");
    expect(calls).toEqual(["https://www.afdb.org/robots.txt"]);
  });
  it("only 'no such file' means no rules; a 429 with Retry-After, a bot check and other errors do not", async () => {
    forgetRefusals();
    vi.stubGlobal("fetch", async (url: string) => {
      const host = new URL(String(url)).host;
      if (host === "none.example.org") return answer(404);
      if (host === "gone.example.org") return answer(410);
      if (host === "busy.example.org") return answer(429, "", { "retry-after": "600" });
      if (host === "wall.example.org") return answer(200, "<!doctype html><html><body>Checking your browser before accessing the site</body></html>");
      if (host === "odd.example.org") return answer(422, "{\"errorCode\":\"HTTP_422\"}");
      return answer(200, "User-agent: *\nDisallow: /private/\n");
    });
    expect(await robotsFor("none.example.org", new Map())).toBe("allow-all");
    expect(await robotsFor("gone.example.org", new Map())).toBe("allow-all");
    expect(await robotsFor("busy.example.org", new Map())).toBe("unreachable");
    expect(refusedHosts().get("busy.example.org")).toBe("HTTP 429, retry after 600 s");
    expect(await robotsFor("wall.example.org", new Map())).toBe("unreachable");
    expect(refusedHosts().has("wall.example.org")).toBe(true);
    expect(await robotsFor("odd.example.org", new Map())).toBe("unreachable");
    const cache = new Map<string, RobotsRules>();
    expect(await allowed("https://ok.example.org/jobs/1", cache)).toBe(true);
    expect(await allowed("https://ok.example.org/private/1", cache)).toBe(false);
  }, 20_000);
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
    expect(staffAppointment(null, "This vacancy shall be filled by a 3-year Term appointment in accordance with the employment rules.")).toBe("Fixed-term");
    expect(staffAppointment(null, "This vacancy shall be filled by a 2-year Contractual appointment.")).toBe("Fixed-term");
    expect(staffAppointment(null, "Contractual Services Officer manages contractual matters.")).toBeNull();
    const unesco = "<p>JOB DETAILS</p><p>Type of contract :</p><p>Project Appointment</p><p>Level :</p><p>P-3</p><p>Duty Station :</p><p>New Delhi</p>";
    expect(normalizeItem(item("Project Liaison Officer", "https://careers.unesco.org/job/New-Delhi-Project-Liaison-Officer/1379846657/", unesco), feed)).toMatchObject({ jobType: "Fixed-term", grade: "P-3", city: "New Delhi" });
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
    for (const t of ["Adviser to the G7", "Liaison Officer, P5 Coordination", "G5 Sahel Programme Officer", "Vitamin D2 Researcher", "Logistics Officer CST I Renk", "Head of Unit"]) expect(detectGrade(t, null), t).toBeNull();
  });
});
