/**
 * The second pair of audits, the parts that need the database (TEST_DATABASE_URL, a THROWAWAY
 * database: tables are emptied). Skipped without one.
 *  - high 1: a website that refuses (429 on robots.txt, 403 on its recruitment system's data address)
 *    gets an outcome written for its listings in the same run, a "not before" time later runs honour,
 *    and never starves the other websites' listings (vacancy pages and the "still open?" check, with
 *    the real steps and fetch stubbed);
 *  - high 2: a closed listing whose feed date moves stays closed with its closing date;
 *  - high 3: tidy writes no closing date (and no page copy of one) it can't attribute for certain;
 *  - medium 4: the import never blanks a stored country it can't determine this time;
 *  - low 10: new page text marks the listing changed.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;
const day = (n: number) => new Date(Date.now() + n * 86_400_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const long = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

describe.skipIf(!TEST_DB)("second audit (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let enrich: typeof import("@/lib/feeds/enrich");
  let sync: typeof import("@/lib/feeds/sync");
  let tidy: typeof import("@/lib/feeds/tidy");

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.SYNC_TIME_BUDGET_MS = "120000";
    delete process.env.INOREADER_FEED_URLS;
    delete process.env.FEED_URLS;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    enrich = await import("@/lib/feeds/enrich");
    sync = await import("@/lib/feeds/sync");
    tidy = await import("@/lib/feeds/tidy");
    enrich._timing.perHostDelayMs = 0;
    enrich._timing.robotsRetryMs = 0;
  });
  afterAll(() => { delete process.env.SYNC_TIME_BUDGET_MS; });

  beforeEach(async () => {
    await sql.unsafe("truncate jobs, job_sources, feeds, organizations, sync_runs, sync_items restart identity cascade");
    await sql`delete from settings where key like 'refused:%' or key like 'tidy_%'`;
    await sql`update locks set locked_until = null, holder = null`;
  });
  afterEach(() => { vi.unstubAllGlobals(); enrich.forgetRefusals(); });

  let n = 0;
  async function job(url: string, over: Record<string, unknown> = {}): Promise<number> {
    n++;
    const host = new URL(url).host;
    const row = { slug: `job-${n}`, title: `Programme Officer ${n}`, apply_url: url, apply_host: host, url_hash: `hash-${n}`, first_seen_at: new Date(Date.now() - 3 * 86_400_000), ...over };
    const [r] = await sql`insert into jobs ${sql(row)} returning id`;
    return Number(r.id);
  }
  const answer = (status: number, body = "", headers: Record<string, string> = {}) => new Response(body, { status, headers });
  const vacancy = `<html><body><main><h1>Programme Officer</h1><p>Duty station: Nairobi, Kenya</p><p>Closing date: ${long(day(20))}</p><p>The officer supports the programme team in its daily work.</p></main></body></html>`;

  describe("high 1: refusing websites", () => {
    const UNHCR = "https://unhcr.wd3.myworkdayjobs.com/External/job/Geneva-Switzerland/Officer_JR";
    const ORACLE = "https://fa-test.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/";
    let calls: string[];
    let unhcrBack = false;
    function stubWeb() {
      calls = [];
      vi.stubGlobal("fetch", async (input: string) => {
        const url = String(input);
        calls.push(url);
        const u = new URL(url);
        if (u.host === "unhcr.wd3.myworkdayjobs.com") {
          if (!unhcrBack) return answer(429, "", { "cf-mitigated": "challenge" });
          if (u.pathname === "/robots.txt") return answer(404);
          return answer(200, JSON.stringify({ jobPostingInfo: { title: "Officer", location: "Geneva", endDate: `${iso(day(20))}T00:00:00Z` } }), { "content-type": "application/json" });
        }
        if (u.host === "fa-test.fa.ocs.oraclecloud.com") {
          if (u.pathname === "/robots.txt") return answer(200, "User-agent: *\nAllow: /\n");
          if (u.pathname.startsWith("/hcmRestApi")) return answer(403, "", { "retry-after": "86400" });
          return answer(200, vacancy, { "content-type": "text/html" });
        }
        if (u.host === "api.smartrecruiters.com" || u.host === "jobs.smartrecruiters.com") {
          if (u.pathname === "/robots.txt") return answer(404);
          if (/companies\/OECD\//.test(u.pathname)) return answer(403);
          if (/companies\/OtherOrg\//.test(u.pathname)) return answer(200, JSON.stringify({ location: { country: "ke", city: "Nairobi", fullLocation: "Nairobi, Kenya" }, typeOfEmployment: { label: "Full-time" } }), { "content-type": "application/json" });
          return answer(200, vacancy, { "content-type": "text/html" });
        }
        if (u.host === "d.example.org") {
          if (u.pathname === "/robots.txt") return answer(404);
          if (u.pathname === "/jobs/1") return answer(200, '<html><body><div id="root"></div><script src="/app.js"></script></body></html>', { "content-type": "text/html" });
          return answer(403);
        }
        if (/^(?:a|b|c|gone)\.example\.org$/.test(u.host)) {
          if (u.pathname === "/robots.txt") return answer(404);
          if (u.host === "gone.example.org") return answer(404, "Not found", { "content-type": "text/html" });
          return answer(200, vacancy, { "content-type": "text/html" });
        }
        return answer(404);
      });
    }

    it("refused listings get 'error' in the same run, do not count towards the limit, and healthy websites are all read", async () => {
      unhcrBack = false;
      // The refusing websites' listings are the newest, so they come first in the queue.
      const fresh = (h: number) => ({ first_seen_at: new Date(Date.now() - h * 3600_000) });
      const unhcr = [];
      for (let i = 1; i <= 4; i++) unhcr.push(await job(`${UNHCR}${i}`, fresh(1)));
      const oracle = [await job(`${ORACLE}24001`, fresh(1)), await job(`${ORACLE}24002`, fresh(1))];
      const oecd = await job("https://jobs.smartrecruiters.com/OECD/744000159633919-records-officer", fresh(2));
      const other = await job("https://jobs.smartrecruiters.com/OtherOrg/744000159633920-driver", fresh(2));
      const healthy = [];
      for (const h of ["a", "a", "a", "b", "b", "b", "c", "c"]) healthy.push(await job(`https://${h}.example.org/jobs/${n + 1}`, fresh(5)));
      stubWeb();
      // Room for the healthy listings, the two SmartRecruiters ones and the first listing of each refusing website
      // (whose own request is the one refused): the other refused listings must not take any of it.
      const r = await enrich.enrichFromVacancyPages({ limit: healthy.length + 4, evenInTests: true });

      const rows = async (ids: number[]) => sql`select id::int, page_result, page_attempts, page_checked_at, deadline::text, country_code from jobs where id = any(${ids}) order by id`;
      // Every healthy listing was read in this run despite the refusing websites ahead of them.
      for (const row of await rows(healthy)) expect(row).toMatchObject({ page_result: "ok", page_attempts: 1, deadline: iso(day(20)), country_code: "KE" });
      // Another employer on the same shared recruitment service is read; the refusing one's page (another host) too.
      expect((await rows([other]))[0]).toMatchObject({ page_result: "ok", country_code: "KE" });
      expect((await rows([oecd]))[0]).toMatchObject({ page_result: "ok" });
      // The refusing websites' listings: a failed reading each, written now (so they leave the front of the queue).
      for (const row of await rows([...unhcr, ...oracle])) {
        expect(row).toMatchObject({ page_result: "error", page_attempts: 1 });
        expect(row.page_checked_at).not.toBeNull();
      }
      // One request to UNHCR (its robots.txt), two to the Oracle address (robots.txt and the first listing's data).
      expect(calls.filter((c) => c.includes("unhcr.wd3"))).toEqual(["https://unhcr.wd3.myworkdayjobs.com/robots.txt"]);
      expect(calls.filter((c) => c.includes("fa-test.fa")).length).toBe(2);
      expect(r.refused).toBe(4); // three UNHCR listings and the second Oracle one, set aside without a request
      expect(r.checked).toBe(healthy.length + 4);
      // "Not before" times kept for later runs: at least 6 hours, Retry-After when longer.
      const kept = Object.fromEntries((await sql`select key, value from settings where key like 'refused:%'`).map((x: { key: string; value: string }) => [x.key, JSON.parse(x.value)]));
      expect(Object.keys(kept).sort()).toEqual(["refused:api.smartrecruiters.com/oecd", "refused:fa-test.fa.ocs.oraclecloud.com", "refused:unhcr.wd3.myworkdayjobs.com"]);
      const hours = (k: string) => (Date.parse(kept[k].until) - Date.now()) / 3600_000;
      expect(hours("refused:unhcr.wd3.myworkdayjobs.com")).toBeGreaterThan(5.9);
      expect(hours("refused:unhcr.wd3.myworkdayjobs.com")).toBeLessThan(6.1);
      expect(hours("refused:fa-test.fa.ocs.oraclecloud.com")).toBeGreaterThan(23.9);

      // A later run while the times hold: the listings fall due again (6 hours on), and are written without a request.
      await sql`update jobs set page_checked_at = now() - interval '7 hours' where id = any(${[...unhcr, ...oracle]})`;
      enrich.forgetRefusals();
      stubWeb();
      await enrich.enrichFromVacancyPages({ evenInTests: true });
      expect(calls.filter((c) => /unhcr\.wd3|fa-test\.fa/.test(c))).toEqual([]);
      for (const row of await rows([...unhcr, ...oracle])) expect(row).toMatchObject({ page_result: "error", page_attempts: 2 });

      // Once UNHCR's time has passed and it answers normally, its listings are read and its kept refusal goes.
      await sql`update settings set value = ${JSON.stringify({ until: new Date(Date.now() - 60_000).toISOString(), why: "HTTP 429" })} where key = 'refused:unhcr.wd3.myworkdayjobs.com'`;
      await sql`update jobs set page_checked_at = now() - interval '7 hours' where id = any(${unhcr})`;
      unhcrBack = true;
      enrich.forgetRefusals();
      stubWeb();
      await enrich.enrichFromVacancyPages({ evenInTests: true });
      for (const row of await rows(unhcr)) expect(row).toMatchObject({ page_result: "ok", page_attempts: 3, deadline: iso(day(20)) });
      expect((await sql`select key from settings where key = 'refused:unhcr.wd3.myworkdayjobs.com'`).length).toBe(0);
    }, 30_000);

    it("the data address's 403 with a day's Retry-After: the listing is not asked again on every run", async () => {
      unhcrBack = false;
      const id = await job(`${ORACLE}24003`);
      stubWeb();
      await enrich.enrichFromVacancyPages({ evenInTests: true });
      expect((await sql`select page_result, page_attempts from jobs where id = ${id}`)[0]).toEqual({ page_result: "error", page_attempts: 1 });
      // The next run, two hours later: not due (6-hour retry), and no request.
      enrich.forgetRefusals();
      stubWeb();
      await enrich.enrichFromVacancyPages({ evenInTests: true });
      expect(calls).toEqual([]);
      expect((await sql`select page_attempts from jobs where id = ${id}`)[0].page_attempts).toBe(1);
    });

    it("a page built by script on a website that refused later in the run is not opened in the browser: a failed reading", async () => {
      const shell = await job("https://d.example.org/jobs/1", { first_seen_at: new Date(Date.now() - 60_000) });
      const refusing = await job("https://d.example.org/jobs/2", { first_seen_at: new Date(Date.now() - 120_000) });
      stubWeb();
      await enrich.enrichFromVacancyPages({ evenInTests: true });
      const rows = await sql`select id::int, page_result from jobs where id = any(${[shell, refusing]}) order by id`;
      expect(rows).toEqual([{ id: shell, page_result: "error" }, { id: refusing, page_result: "error" }]);
      expect(calls.filter((c) => c.includes("d.example.org"))).toEqual(["https://d.example.org/robots.txt", "https://d.example.org/jobs/1", "https://d.example.org/jobs/2"]);
    });

    it("'still open?': refused listings are written as 'unknown', and pages already gone behind them are closed in the same run", async () => {
      unhcrBack = false;
      // The refusing website's listings are the oldest, so they come first in the queue.
      const old = (d: number) => ({ first_seen_at: new Date(Date.now() - d * 86_400_000) });
      const refusedIds = [await job(`${UNHCR}11`, old(30)), await job(`${UNHCR}12`, old(29)), await job(`${UNHCR}13`, old(28))];
      const goneIds = [await job("https://gone.example.org/jobs/1", old(10)), await job("https://gone.example.org/jobs/2", old(10)), await job("https://gone.example.org/jobs/3", old(10))];
      const board = await job("https://www.impactpool.org/jobs/123", old(40));
      stubWeb();
      // Room for the first refused listing (its own request is refused) and the three gone pages.
      const r = await enrich.recheckUndatedJobs({ limit: 4, evenInTests: true });
      const rows = await sql`select id::int, status, live_result, live_checked_at from jobs where id = any(${[...refusedIds, ...goneIds, board]}) order by id`;
      const by = (id: number) => rows.find((x: { id: number }) => x.id === id);
      for (const id of goneIds) expect(by(id)).toMatchObject({ status: "archived", live_result: "closed" });
      for (const id of [...refusedIds, board]) {
        expect(by(id)).toMatchObject({ status: "active", live_result: "unknown" });
        expect(by(id).live_checked_at).not.toBeNull();
      }
      expect(r).toMatchObject({ checked: 4, closed: 3, unknown: 1, refused: 2 });
      expect(calls.filter((c) => c.includes("unhcr.wd3"))).toEqual(["https://unhcr.wd3.myworkdayjobs.com/robots.txt"]);
    });
  });

  describe("imports and tidy", () => {
    let server: Server;
    let xml = "";
    beforeAll(async () => {
      server = createServer((req, res) => { res.writeHead(req.url === "/feed.xml" ? 200 : 404, { "content-type": "application/rss+xml" }); res.end(req.url === "/feed.xml" ? xml : ""); });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    });
    afterAll(async () => { server?.closeAllConnections?.(); await new Promise((r) => server.close(r)); });
    const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const feedOf = (items: { title: string; link: string; body: string; pub: Date }[]) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Feed</title><link>https://feeds.example.org/</link><description>Test</description>${
      items.map((i) => `<item><title>${esc(i.title)}</title><link>${esc(i.link)}</link><guid>${esc(i.link)}</guid><pubDate>${i.pub.toUTCString()}</pubDate><description>${esc(i.body)}</description></item>`).join("")}</channel></rss>`;
    const addFeed = async () => sql`insert into feeds (name, url, content_policy) values ('Feed', ${`http://127.0.0.1:${(server.address() as AddressInfo).port}/feed.xml`}, 'full')`;
    const run = async () => { await sql`update locks set locked_until = null, holder = null`; return sync.runSync("manual"); };

    it("high 2: an expired listing whose feed date moves to today stays expired with its closing date; a new item found after its closing date is closed", async () => {
      await addFeed();
      const closed = { title: "Finance Assistant", link: "https://jobs.example.org/job/8001", body: `<p>Closing date: ${long(day(-4))}</p><p>Keeps the accounts.</p>` };
      // And one whose next version no longer gives its closing date at all.
      const dropped = { title: "Procurement Assistant", link: "https://jobs.example.org/job/8003", body: `<p>Closing date: ${long(day(-2))}</p><p>Buys supplies.</p>` };
      xml = feedOf([{ ...closed, pub: day(-13) }, { ...dropped, pub: day(-10) }]);
      await run();
      const droppedFirst = (await sql`select status, deadline::text, listed_at, first_seen_at, held from jobs where apply_url = ${dropped.link}`)[0];
      expect(droppedFirst).toMatchObject({ status: "expired", deadline: iso(day(-2)) });
      const first = (await sql`select status, deadline::text, listed_at, first_seen_at, held from jobs where apply_url = ${closed.link}`)[0];
      expect(first).toMatchObject({ status: "expired", deadline: iso(day(-4)) });
      // The second run: the feed dates the item today (an edit), and a new item turns up after its own closing date.
      const late = { title: "Logistics Clerk", link: "https://jobs.example.org/job/8002", body: `<p>Closing date: ${long(day(-3))}</p><p>Moves supplies.</p>` };
      xml = feedOf([{ ...closed, pub: new Date() }, { ...late, pub: new Date() }, { ...dropped, body: "<p>Buys supplies.</p>", pub: new Date() }]);
      await run();
      expect((await sql`select status, deadline::text, listed_at, first_seen_at, held from jobs where apply_url = ${dropped.link}`)[0]).toEqual(droppedFirst);
      expect((await sql`select status, deadline::text, listed_at, first_seen_at, held from jobs where apply_url = ${closed.link}`)[0]).toEqual(first);
      expect((await sql`select status, deadline::text from jobs where apply_url = ${late.link}`)[0]).toEqual({ status: "expired", deadline: iso(day(-3)) });
    });

    it("medium 4: Workday places are read, and a stored country the item can't give is never blanked", async () => {
      await addFeed();
      const items = [
        { title: "Field Officer", link: "https://acme.wd3.myworkdayjobs.com/en-US/External/job/Tapachula-Mexico/Field-Officer_R1", body: "<p>Works with partners.</p>", pub: day(-2) },
        { title: "Driver", link: "https://acme.wd3.myworkdayjobs.com/en-US/External/job/Kenya-Nairobi/Driver_R2", body: "<p>Drives.</p>", pub: day(-2) },
        { title: "Records Clerk", link: "https://jobs.example.org/job/8101", body: "<p>Keeps the records.</p>", pub: day(-2) },
        { title: "Archivist", link: "https://jobs.example.org/job/8102", body: "<p>Location: Rome; Geneva</p><p>Keeps the archive.</p>", pub: day(-2) },
      ];
      xml = feedOf(items);
      await run();
      const place = async (link: string) => (await sql`select country_code, city from jobs where apply_url = ${link}`)[0];
      expect(await place(items[0].link)).toEqual({ country_code: "MX", city: "Tapachula" });
      expect(await place(items[1].link)).toEqual({ country_code: "KE", city: "Nairobi" });
      // A country found later (a page, tidy): the next import, which can't tell one from the item, keeps it.
      await sql`update jobs set country_code = 'UG', city = 'Kampala', location_text = 'Kampala, Uganda' where apply_url = ${items[2].link}`;
      await run();
      expect(await place(items[2].link)).toEqual({ country_code: "UG", city: "Kampala" });
      // A wrong country an earlier rule stored for a place in several countries goes: that the item says.
      await sql`update jobs set country_code = 'IT', city = 'Geneva', location_text = 'Rome; Geneva' where apply_url = ${items[3].link}`;
      await run();
      expect(await place(items[3].link)).toEqual({ country_code: null, city: null });
    });

    it("high 3: tidy writes no closing date from a posting-date layout, nor on the day of publication", async () => {
      const posted = await job("https://jobs.example.org/job/8201", { published_at: new Date(), status: "active",
        description_html: `<table><tr><th>Posted on</th><th>Application deadline</th></tr><tr><td>${long(new Date())}</td><td>${long(day(20))}</td></tr></table><p>Supports the team.</p>` });
      const sameDay = await job("https://jobs.example.org/job/8202", { published_at: new Date(Date.now() - 3600_000), status: "active",
        description_html: `<p>Some text.</p><p>Closing date: ${long(new Date(Date.now() - 3600_000))}</p>` });
      const fine = await job("https://jobs.example.org/job/8203", { published_at: day(-2), status: "active",
        description_html: `<p>Supports the team.</p><p>Closing date: ${long(day(20))}</p>` });
      await tidy.tidyListings();
      const row = async (id: number) => (await sql`select deadline::text, page_deadline::text, status from jobs where id = ${id}`)[0];
      expect(await row(posted)).toEqual({ deadline: null, page_deadline: null, status: "active" });
      expect(await row(sameDay)).toEqual({ deadline: null, page_deadline: null, status: "active" });
      expect(await row(fine)).toEqual({ deadline: iso(day(20)), page_deadline: iso(day(20)), status: "active" });
    });
  });

  it("low 10: a page reading that stores new page text without facts marks the listing changed", async () => {
    const id = await job("https://jobs.example.org/job/8301", { updated_at: new Date(Date.now() - 86_400_000) });
    const due = (await sql`select id::int as id, title, apply_url, apply_host, deadline::text as deadline, country_code, location_text, job_type, grade, min_experience_years, languages, page_attempts, description_html, ai_checked_at, organization_id::int as organization_id from jobs where id = ${id}`)[0];
    const r = { checked: 0, withFacts: 0, nothing: 0, blocked: 0, errors: 0, skipped: 0, refused: 0, rendered: 0, renderedWithFacts: 0, ai: { asked: 0, filled: 0, rejected: 0, tokensIn: 0, tokensOut: 0, why: {} }, filled: { deadline: 0, place: 0, jobType: 0, grade: 0, experience: 0, languages: 0 }, via: {} };
    await enrich.save(due, "none", null, r, "The officer supports the team. ".repeat(10));
    const after = (await sql`select updated_at from jobs where id = ${id}`)[0].updated_at;
    expect(Date.now() - new Date(after).getTime()).toBeLessThan(60_000);
  });
});
