/**
 * "Leave out places" (xwhere): a left-out country or region removes the vacancies whose place is known
 * and in it (by the same rule as Where: the vacancy's country, or a country its location names), and
 * keeps remote vacancies and vacancies with no known place; the counts follow, and the paid alerts
 * honour it like any filter. Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database
 * (tables are emptied). Email sending (Resend) is replaced by a stub.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("leave out places (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let jobs: typeof import("@/lib/jobs");
  const sent: { to: string; text: string; html: string }[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.RESEND_API_KEY = "re_test_stub";
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      if (!String(url).startsWith("https://api.resend.com/")) throw new Error(`unexpected fetch in test: ${url}`);
      const body = JSON.parse(String(init?.body ?? "null"));
      for (const m of Array.isArray(body) ? body : [body]) sent.push({ to: m.to[0], text: m.text, html: m.html });
      return Response.json(Array.isArray(body) ? { data: body.map(() => ({ id: "stub" })) } : { id: "stub" });
    });
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate subscribers, saved_searches, jobs, job_sources, organizations, digests restart identity cascade");
    await sql`update locks set locked_until = null, holder = null`;
    jobs = await import("@/lib/jobs");

    const [{ id: org }] = await sql`insert into organizations (slug, name, logo_checked_at) values ('place-agency', 'Place Agency', now()) returning id`;
    // title, country, location text, remote
    const rows: [string, string | null, string | null, boolean][] = [
      ["Nairobi Officer", "KE", "Nairobi, Kenya", false],
      ["Kampala Officer", "UG", "Kampala, Uganda", false],
      ["Two Country Officer", "UG", "Kampala, Uganda; Nairobi, Kenya", false],
      ["Home Based Officer", "KE", "Home-based, Kenya", true],
      ["Telework Officer", "KE", "Telework", false],
      ["Placeless Officer", null, null, false],
      ["Paris Officer", "FR", "Paris, France", false],
    ];
    for (const [i, [title, cc, loc, remote]] of rows.entries()) {
      await sql`
        insert into jobs (slug, title, organization_id, country_code, location_text, is_remote, apply_url, apply_host, url_hash, status, first_seen_at, published_at)
        values (${`x-${i}`}, ${title}, ${org}, ${cc}, ${loc}, ${remote}, ${`https://example.org/x/${i}`}, 'example.org', ${`x-hash-${i}`}, 'active',
                now() - interval '2 hours', now() - interval '2 hours')`;
    }
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql?.end();
  });

  const titles = async (f: Parameters<typeof jobs.searchJobs>[0]) => (await jobs.searchJobs(f, 50)).items.map((j) => j.title).sort();

  it("leaves out a country's vacancies, keeps those that also name another place, and remote and placeless ones", async () => {
    expect(await titles({ xwhere: ["kenya"] })).toEqual(["Home Based Officer", "Kampala Officer", "Paris Officer", "Placeless Officer", "Telework Officer", "Two Country Officer"]);
    expect(await titles({ xwhere: ["kenya", "uganda"] })).toEqual(["Home Based Officer", "Paris Officer", "Placeless Officer", "Telework Officer"]);
  });

  it("leaves out a whole region, and works with Where and the other filters", async () => {
    expect(await titles({ xwhere: ["region-africa"] })).toEqual(["Home Based Officer", "Paris Officer", "Placeless Officer", "Telework Officer"]);
    expect(await titles({ xwhere: ["region-europe"], q: "officer" })).not.toContain("Paris Officer");
    // Where Kenya or Uganda, but not Kenya: Uganda, and the two-country listing (it can be done in Uganda).
    expect(await titles({ country: ["kenya", "uganda"], xwhere: ["kenya"] })).toEqual(["Home Based Officer", "Kampala Officer", "Telework Officer", "Two Country Officer"]);
  });

  it("keeps the counts right", async () => {
    const f = await jobs.filteredFacets({ xwhere: ["kenya"] });
    // Removing the filter shows every vacancy again.
    expect(f.without.xwhere).toBe(7);
    expect(f.countries.find((c) => c.slug === "france")?.count).toBe(1);
    expect(f.countries.find((c) => c.slug === "uganda")?.count).toBe(2); // Kampala, and the Kenya-and-Uganda listing
    expect(await jobs.countJobs({ xwhere: ["kenya"] })).toBe(6);
  });

  it("is honoured by the email alerts", async () => {
    const [s] = await sql`
      insert into subscribers (email, status, confirmed_at, wants_alerts, frequency, billing_status, unsubscribe_token)
      values ('leave-out@example.org', 'confirmed', now(), true, 'daily', 'active', ${"unsub-leave-out".padEnd(24, "x")}) returning id::int as id`;
    await sql`insert into saved_searches (subscriber_id, search, label) values (${s.id}, 'xwhere=region-africa', 'not in Africa')`;
    const { runAlerts } = await import("@/lib/digest");
    expect(await runAlerts()).toMatchObject({ status: "sent", sent: 1 });
    const mail = sent.find((m) => m.to === "leave-out@example.org")!;
    expect(mail.text).toContain("Paris Officer");
    expect(mail.text).toContain("Placeless Officer");
    expect(mail.text).toContain("Home Based Officer");
    for (const t of ["Nairobi Officer", "Kampala Officer", "Two Country Officer"]) expect(mail.text).not.toContain(t);
  });
});
