/**
 * Review, low 12: the import and the tidy pass must agree. A feed with the items the audit and the
 * reviews turned on (an employer named by its recruitment account, a headquarters address, places
 * with placeholder words, a remote post filed under its posting office, a careers front page, a
 * roster, a table of dates) is imported and tidied twice against a THROWAWAY database
 * (TEST_DATABASE_URL; tables are emptied): the second run changes nothing, and a dry run of the tidy
 * pass afterwards finds nothing left to do. Skipped without a database.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;
const day = (n: number) => new Date(Date.now() + n * 86_400_000);
const long = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const ITEMS: { title: string; link: string; body: string }[] = [
  { title: "Global Fund Grant Finance Manager", link: "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Bangui-Central-African-Republic/Global-Fund-Grant-Finance-Manager_JR54024-1", body: "<p>Keeps the grant's accounts.</p>" },
  { title: "Stationery Buyer - Contract Agent FGIV - EEAS Headquarters - Job no 000001", link: "https://www.eeas.europa.eu/eeas/stationery-buyer-contract-agent-fgiv-eeas-headquarters-rmtso2-job-no-000001_en", body: "<p>Buys paper and pens for the office.</p>" },
  { title: "Field Monitor", link: "https://jobs.example.org/job/5001", body: "<p>Location: Various locations, Kenya</p><p>Visits project sites.</p>" },
  { title: "Programme Clerk", link: "https://jobs.example.org/job/5002", body: "<p>Location: Unavailable, India</p><p>Files the programme's papers.</p>" },
  { title: "Climate and Health Consultant", link: "https://paho.wd5.myworkdayjobs.com/pahocareers/job/Off-Site/PAHO-Consultant---Climate-and-Health_Req-06211", body: "<p>Location: Off Site</p><p>Country: United States</p><p>Writes a guidance note.</p>" },
  { title: "Africa Strategy Workplan Consultant", link: "https://jobs.unicef.org/jobs/consultant-for-2027-africa-strategy-workplan-addis-ababa-ethiopia-2-months-remote-597524-united-states-new-york", body: "<p>Location: United States</p><p>Drafts the workplan.</p>" },
  { title: "SECONDMENT HR Generalist", link: "https://209400.jobs2web.com/job/Multiple-Duty-Station-SECONDMENT-HR-Generalist/1458100300/", body: "<p>Location: Multiple Duty Station, Multiple Duty Station</p><p>Supports the HR team.</p>" },
  { title: "Business Analyst", link: "https://iaea.taleo.net/careersection/ex/jobdetail.ftl?job=2026/0453%20(010322)&tz=GMT%2B00%3A00&tzname=UTC", body: "<p>Organization: International Atomic Energy Agency</p><p>Location: Business Analysis Team, SGIS</p><p>Analyses business needs.</p>" },
  { title: "Business Analyst (SG)(P3)", link: "http://iaea.taleo.net/careersection/ex/jobdetail.ftl?lang=en&job=2026/0453%20(010322)", body: "<p>Organization: International Atomic Energy Agency</p><p>Location: Business Analysis Team, SGIS</p><p>Analyses business needs.</p>" },
  { title: "Global Roster – Child Protection Technical Advisor", link: "https://jobs.example.org/job/5003", body: "<p>A list of advisers who may be called on.</p>" },
  { title: "Talent Pool Manager", link: "https://jobs.example.org/job/5004", body: "<p>Duty station: Geneva</p><p>Runs the talent pool.</p>" },
  { title: "Project Associate", link: "https://www.iom.int/careers", body: "<p>Supports the project team.</p>" },
  { title: "Invitation to submit offers for local consultancy services – EU4RIVERS", link: "https://jobs.example.org/job/5005", body: "<p>A call for offers.</p>" },
  { title: "Kite Mechanics Engineer", link: "https://careers.cern/jobs/ab-cd-efg-2026-190-grap/", body: "<p>Spoken and written English, with a commitment to learn French.</p>" },
  { title: "Finance Officer", link: "https://jobs.example.org/job/5006", body: `<p>Duty station: Nairobi, Kenya</p><p>Closing date: ${long(day(30))}</p><p>Fluency in English and French is required.</p>` },
  { title: "Records Officer", link: "https://jobs.example.org/job/5007", body: `<table><tr><th>Posted</th><th>Closing date</th></tr><tr><td>${long(day(-5))}</td><td>${long(day(30))}</td></tr></table><p>Keeps the records.</p>` },
  { title: "Field Officer", link: "https://jobs.example.org/job/5008", body: "<p>Duty station: San José del Guaviare</p><p>Works with farmers.</p>" },
  { title: "IT Operations Assistant G5, Dushanbe", link: "https://wd3.myworkdaysite.com/recruiting/wfp/job_openings/job/Dushanbe-Tajikistan-Republic-Of/IT-Operations-Assistant-G5---Dushanbe_JR128823-2", body: "<p>Staffing Exercise : undefined</p><p>Keeps the office computers running.</p>" },
];

describe.skipIf(!TEST_DB)("import and tidy agree: a second run changes nothing (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let server: Server;
  let sync: typeof import("@/lib/feeds/sync");
  let tidy: typeof import("@/lib/feeds/tidy");

  const snapshot = async () => sql`
    select j.id::int, j.title, j.slug, o.name as org, j.country_code, j.city, j.location_text, j.is_remote, j.job_type, j.grade, j.languages, j.desirable_languages,
           j.deadline::text, j.status, j.removed_reason, j.apply_url, j.description_html, j.summary, j.held,
           j.page_country_code, j.page_city, j.page_location_text, j.page_languages
      from jobs j left join organizations o on o.id = j.organization_id order by j.id`;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.SYNC_TIME_BUDGET_MS = "120000";
    delete process.env.INOREADER_FEED_URLS;
    delete process.env.FEED_URLS;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate jobs, job_sources, feeds, organizations, sync_runs, sync_items restart identity cascade");
    await sql`delete from settings where key like 'tidy_%'`;
    await sql`update locks set locked_until = null, holder = null`;
    sync = await import("@/lib/feeds/sync");
    tidy = await import("@/lib/feeds/tidy");
    // Built once, so both runs read the very same feed.
    const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const pub = day(-5).toUTCString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Review feed</title><link>https://feeds.example.org/</link><description>Items for the tests</description>${
      ITEMS.map((i) => `<item><title>${esc(i.title)}</title><link>${esc(i.link)}</link><guid>${esc(i.link)}</guid><pubDate>${pub}</pubDate><description>${esc(i.body)}</description></item>`).join("")}</channel></rss>`;
    server = createServer((req, res) => { res.writeHead(req.url === "/feed.xml" ? 200 : 404, { "content-type": "application/rss+xml" }); res.end(req.url === "/feed.xml" ? xml : ""); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    await sql`insert into feeds (name, url, content_policy) values ('Review feed', ${`http://127.0.0.1:${(server.address() as AddressInfo).port}/feed.xml`}, 'full')`;
  });

  afterAll(async () => {
    delete process.env.SYNC_TIME_BUDGET_MS;
    server?.closeAllConnections?.();
    await new Promise((r) => (server ? server.close(r) : r(null)));
  });

  it("the first run imports and tidies; the second changes nothing; nothing is left for a third", async () => {
    // Started from the website ("manual"): the same import and tidy as the scheduled run, without its visits to other websites.
    const first = await sync.runSync("manual");
    expect(first.status).toBe("success");
    expect(first.created).toBe(ITEMS.length - 1); // the tender is not imported
    const afterFirst = await snapshot();

    await sql`update locks set locked_until = null, holder = null`;
    const second = await sync.runSync("manual");
    expect(second.status).toBe("success");
    expect({ created: second.created, updated: second.updated }).toEqual({ created: 0, updated: 0 });
    expect(await snapshot()).toEqual(afterFirst);

    const left = await tidy.tidyListings({ dryRun: true });
    expect({ ...left, checked: 0, lines: left.lines }).toEqual({ checked: 0, titles: 0, employers: 0, descriptions: 0, grades: 0, places: 0, links: 0, deadlines: 0, removed: 0, relisted: 0, languages: 0, lines: [] });
  });

  it("what the two runs left is right", async () => {
    const rows = await snapshot();
    const by = (title: string) => rows.find((r: { title: string }) => r.title === title || r.title.startsWith(`${title} `));
    expect(by("Global Fund Grant Finance Manager")).toMatchObject({ org: "World Vision", status: "active" });
    expect(by("Stationery Buyer")).toMatchObject({ country_code: "BE", city: "Brussels", location_text: "Brussels, Belgium" });
    expect(by("Field Monitor")).toMatchObject({ country_code: "KE", city: null, location_text: "Kenya" });
    expect(by("Programme Clerk")).toMatchObject({ country_code: "IN", city: null, location_text: "India" });
    expect(by("Climate and Health Consultant")).toMatchObject({ country_code: "US", city: null, location_text: "United States" });
    expect(by("Africa Strategy Workplan Consultant")).toMatchObject({ country_code: null, city: null, location_text: null, is_remote: true });
    expect(by("SECONDMENT HR Generalist")).toMatchObject({ country_code: null, city: null, location_text: null });
    expect(by("Field Officer")).toMatchObject({ country_code: null, location_text: "San José del Guaviare" });
    expect(by("Talent Pool Manager")).toMatchObject({ status: "active", country_code: "CH" });
    expect(by("Project Associate")).toMatchObject({ status: "removed", removed_reason: tidy.REMOVED.link });
    expect(by("Kite Mechanics Engineer")).toMatchObject({ languages: null, desirable_languages: ["French"] });
    expect(by("Finance Officer")).toMatchObject({ languages: ["French"], country_code: "KE", status: "active" });
    expect(by("Finance Officer").deadline).toBe(day(30).toISOString().slice(0, 10));
    // The table's first date is the posting date: no closing date, and the listing stays open.
    expect(by("Records Officer")).toMatchObject({ deadline: null, status: "active" });
    expect(by("IT Operations Assistant G5, Dushanbe")).toMatchObject({ grade: "G-5", country_code: "TJ", city: "Dushanbe" });
    expect(by("IT Operations Assistant G5, Dushanbe").description_html).not.toMatch(/undefined/);
    // The two copies of one IAEA posting: one listed, one taken down as its duplicate.
    const copies = rows.filter((r: { title: string }) => r.title.startsWith("Business Analyst"));
    expect(copies.map((r: { status: string }) => r.status).sort()).toEqual(["active", "removed"]);
    expect(rows.some((r: { title: string }) => /Invitation to submit offers/.test(r.title))).toBe(false);
  });
});
