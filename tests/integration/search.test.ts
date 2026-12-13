/**
 * Job search against a THROWAWAY database (TEST_DATABASE_URL; tables are emptied).
 * Skipped without one, like the other integration tests.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("job search (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let jobs: typeof import("@/lib/jobs");
  let countFor: typeof import("@/lib/landing").countFor;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate jobs, job_sources, organizations restart identity cascade");
    jobs = await import("@/lib/jobs");
    countFor = (await import("@/lib/landing")).countFor;

    const [unicef] = await sql`insert into organizations (slug, name, short_name, org_type) values ('unicef', 'United Nations Children''s Fund', 'UNICEF', 'UN system') returning id`;
    const [ngo] = await sql`insert into organizations (slug, name, short_name, org_type) values ('helpers', 'Helpers International', null, 'NGO') returning id`;
    const future = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const past = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const rows: [string, number, string | null, string, string, string | null, string, string][] = [
      // title, org, country_code, location_text, category, grade, deadline, status
      ["Regional WASH Specialist", unicef.id, "KE", "Nairobi, Kenya; Kampala, Uganda", "programme-management", "P-4", future, "active"],
      ["National Health Officer", unicef.id, "KE", "Kisumu, Kenya", "health", "NO-B", future, "active"],
      ["Field Assistant", ngo.id, "UG", "Gulu, Uganda", "administration", "NPSA-6", future, "active"],
      ["Humanitarian Coordinator", ngo.id, "SD", "Khartoum, Sudan", "programme-management", "D-1", future, "active"],
      ["Logistics Officer", ngo.id, "SS", "Juba, South Sudan", "procurement-logistics", "P-3", future, "active"],
      ["Data Officer", unicef.id, "KE", "Nairobi, Kenya", "data-analytics", "P-2", past, "active"],
      ["Statistician", ngo.id, null, "Home-based", "data-analytics", null, future, "active"],
    ];
    for (const [i, [title, org, cc, loc, cat, grade, deadline, status]] of rows.entries()) {
      await sql`
        insert into jobs (slug, title, organization_id, country_code, location_text, category, grade, apply_url, apply_host, url_hash, deadline, status)
        values (${`job-${i}`}, ${title}, ${org}, ${cc}, ${loc}, ${cat}, ${grade}, ${`https://example.org/${i}`}, 'example.org', ${`hash-${i}`}, ${deadline}, ${status})`;
    }
  });

  afterAll(async () => {
    await sql?.end();
  });

  const titles = async (f: Parameters<typeof jobs.searchJobs>[0]) => (await jobs.searchJobs(f, 50, { looseFallback: true })).items.map((j) => j.title).sort();

  it("matches a country named in the location text, not only the country column", async () => {
    expect(await titles({ country: ["uganda"] })).toEqual(["Field Assistant", "Regional WASH Specialist"]);
    expect(await titles({ q: "jobs in uganda" })).toEqual(["Field Assistant", "Regional WASH Specialist"]);
    // "South Sudan" is not "Sudan".
    expect(await titles({ country: ["sudan"] })).toEqual(["Humanitarian Coordinator"]);
    expect(await countFor({ country: ["uganda"] })).toBe(2);
  });

  it("counts a listing under every country it names, and once per region", async () => {
    const countries = await jobs.countryFacets();
    expect(countries.find((c) => c.slug === "kenya")?.count).toBe(2);
    expect(countries.find((c) => c.slug === "uganda")?.count).toBe(2);
    expect(countries.find((c) => c.slug === "sudan")?.count).toBe(1);
    expect((await jobs.regionFacets()).find((r) => r.slug === "africa")?.count).toBe(5);
  });

  it("matches organization short names and category names", async () => {
    expect(await titles({ q: "unicef health" })).toEqual(["National Health Officer"]);
    // The field of work alone isn't enough: a result must hold the word ("procurement" isn't in this logistics post).
    expect(await titles({ q: "procurement" })).toEqual([]);
  });

  it("falls back to any word when no listing has them all, and says so", async () => {
    const strict = await jobs.searchJobs({ q: "statistician zzzz" });
    expect(strict.total).toBe(0);
    expect(strict.matchMode).toBe("all");
    const loose = await jobs.searchJobs({ q: "statistician zzzz" }, 20, { looseFallback: true });
    expect(loose.matchMode).toBe("any");
    expect(loose.items.map((j) => j.title)).toEqual(["Statistician"]);
    const none = await jobs.searchJobs({ q: "yyyy zzzz" }, 20, { looseFallback: true });
    expect(none.total).toBe(0);
    expect(none.matchMode).toBe("all");
  });

  it("hides local-only posts and filters by grade group or single grade", async () => {
    expect(await titles({ country: ["kenya"], hidelocal: true })).toEqual(["Regional WASH Specialist"]);
    expect(await titles({ grade: ["SC"] })).toEqual(["Field Assistant"]);
    expect(await titles({ grade: ["P"] })).toEqual(["Logistics Officer", "Regional WASH Specialist"]);
    expect(await titles({ grade: ["P-3"] })).toEqual(["Logistics Officer"]);
  });

  it("filters by the degree asked for (with those that don't state one on request), and leaves organizations out", async () => {
    const future = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const [org] = await sql`insert into organizations (slug, name, short_name, org_type) values ('leave-me-out', 'Leave Me Out Agency', 'LMOA', 'UN system') on conflict (slug) do update set name = excluded.name returning id::int as id`;
    const rows: [string, string | null, number | null][] = [["Officer Masters", "Master's", null], ["Officer Bachelors", "Bachelor's", null], ["Officer Unstated", null, null], ["Officer Excluded", "Master's", org.id]];
    for (const [i, [title, edu, orgId]] of rows.entries()) {
      await sql`
        insert into jobs (slug, title, country_code, location_text, category, apply_url, apply_host, url_hash, deadline, status, min_education, organization_id)
        values (${`edu-${i}`}, ${title}, 'FJ', 'Suva, Fiji', 'communications', ${`https://example.org/edu/${i}`}, 'example.org', ${`edu-hash-${i}`}, ${future}, 'active', ${edu}, ${orgId})`;
    }
    expect(await titles({ country: ["fiji"], q: "officer", edu: ["master"] })).toEqual(["Officer Excluded", "Officer Masters"]);
    expect(await titles({ country: ["fiji"], q: "officer", edu: ["master", "bachelor"], xorg: ["leave-me-out"] })).toEqual(["Officer Bachelors", "Officer Masters"]);
    expect(await titles({ country: ["fiji"], q: "officer", edu: ["master"], unstated: true, xorg: ["leave-me-out"] })).toEqual(["Officer Masters", "Officer Unstated"]);
    expect(jobs.jobsUrl({ edu: ["master"], xorg: ["leave-me-out"] })).toBe("/jobs?edu=master&xorg=leave-me-out");
    expect(jobs.parseFilters({ edu: ["master", "nonsense"], xorg: "leave-me-out" })).toMatchObject({ edu: ["master"], xorg: ["leave-me-out"] });
    const facets = await jobs.filteredFacets({ country: ["fiji"], q: "officer" });
    expect(facets.edus.find((e) => e.value === "master")?.count).toBe(2);
    await sql`delete from jobs where slug like 'edu-%'`;
  });

  it("finds vacancies matching any of several keywords, each keyword in full", async () => {
    const future = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    for (const [i, title] of ["Intelligence Analyst", "Data Analyst", "Global Health Officer", "Intelligence Officer"].entries()) {
      await sql`
        insert into jobs (slug, title, country_code, location_text, category, apply_url, apply_host, url_hash, deadline, status)
        values (${`kw-${i}`}, ${title}, 'FJ', 'Suva, Fiji', 'communications', ${`https://example.org/kw/${i}`}, 'example.org', ${`kw-hash-${i}`}, ${future}, 'active')`;
    }
    expect(await titles({ country: ["fiji"], q: "intelligence analyst, data analyst" })).toEqual(["Data Analyst", "Intelligence Analyst"]);
    // One keyword: all its words, as before.
    expect(await titles({ country: ["fiji"], q: "intelligence analyst" })).toEqual(["Intelligence Analyst"]);
    // Titles only: a vacancy that only mentions the keyword in its text is left out.
    await sql`update jobs set summary = 'Works closely with the analyst team of the ministry.' where slug = 'kw-2'`;
    expect(await titles({ country: ["fiji"], q: "analyst" })).toEqual(["Data Analyst", "Global Health Officer", "Intelligence Analyst"]);
    expect(await titles({ country: ["fiji"], q: "analyst", intitle: true })).toEqual(["Data Analyst", "Intelligence Analyst"]);
    expect(await titles({ country: ["fiji"], q: "intelligence, health", intitle: true })).toEqual(["Global Health Officer", "Intelligence Analyst", "Intelligence Officer"]);
    expect(jobs.jobsUrl({ q: "data", intitle: true })).toBe("/jobs?q=data&intitle=1");
    expect(jobs.jobsUrl({ intitle: true })).toBe("/jobs");
    await sql`delete from jobs where slug like 'kw-%'`;
  });

  it("hides internships and traineeships by contract type or title word, never 'International' or 'Internal'", async () => {
    const future = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const extra: [string, string | null][] = [
      ["Communications Intern", null], ["Blue Book Traineeship", null], ["Pasantía en Comunicación", null], ["Programme Support", "Internship"],
      ["International Consultant", "Consultancy"], ["Internal Auditor", null],
    ];
    for (const [i, [title, type]] of extra.entries()) {
      await sql`
        insert into jobs (slug, title, country_code, location_text, category, job_type, apply_url, apply_host, url_hash, deadline, status)
        values (${`fj-${i}`}, ${title}, 'FJ', 'Suva, Fiji', 'communications', ${type}, ${`https://example.org/fj/${i}`}, 'example.org', ${`fj-hash-${i}`}, ${future}, 'active')`;
    }
    expect(await titles({ country: ["fiji"] })).toHaveLength(6);
    expect(await titles({ country: ["fiji"], hideintern: true })).toEqual(["Internal Auditor", "International Consultant"]);
    expect(jobs.jobsUrl({ hideintern: true })).toBe("/jobs?hideintern=1");
    // Consultancies and volunteer posts, by contract type or title word; "Consular" is not a consultancy.
    await sql`update jobs set title = 'Consular Assistant' where slug = 'fj-5'`;
    expect(await titles({ country: ["fiji"], hideconsult: true })).not.toContain("International Consultant");
    expect(await titles({ country: ["fiji"], hideconsult: true })).toContain("Consular Assistant");
    await sql`update jobs set title = 'UN Volunteer Communications Officer' where slug = 'fj-0'`;
    expect(await titles({ country: ["fiji"], hidevol: true })).not.toContain("UN Volunteer Communications Officer");
    expect(jobs.jobsUrl({ hideconsult: true, hidevol: true })).toBe("/jobs?hideconsult=1&hidevol=1");
    expect(jobs.parseFilters({ hideintern: "1" }).hideintern).toBe(true);
    // Secondments, by the word in the title; "Second Officer" and "Secondary" stay.
    await sql`update jobs set title = 'SECONDMENT – Policy Advisor' where slug = 'fj-1'`;
    await sql`update jobs set title = 'Seconded National Experts 2026-2028' where slug = 'fj-2'`;
    await sql`update jobs set title = 'Second Officer, Secondary Education' where slug = 'fj-3'`;
    const noSecond = await titles({ country: ["fiji"], hidesecond: true });
    expect(noSecond).not.toContain("SECONDMENT – Policy Advisor");
    expect(noSecond).not.toContain("Seconded National Experts 2026-2028");
    expect(noSecond).toContain("Second Officer, Secondary Education");
    expect(jobs.jobsUrl({ hidesecond: true })).toBe("/jobs?hidesecond=1");
    expect(jobs.parseFilters({ hidesecond: "1" }).hidesecond).toBe(true);
    await sql`delete from jobs where slug like 'fj-%'`;
  });

  it("gives option counts for the other filters and the count without each filter", async () => {
    const f = await jobs.filteredFacets({ country: ["kenya"], grade: ["D-1"] });
    expect(f.without).toEqual({ where: 1, grade: 2 });
    expect(f.grades.filter((g) => g.count > 0).map((g) => g.grade).sort()).toEqual(["NO-B", "P-4"]);
    expect(f.countries.find((c) => c.slug === "sudan")?.count).toBe(1);
    // Kenya has no vacancies for this search but had some before: still offered, with 0.
    expect(f.countries.find((c) => c.slug === "kenya")?.count ?? 0).toBe(0);
  });
  it("admin's vacancy breakdown: listed equals the site's count; held, duplicate and past-deadline rows explain the rest", async () => {
    const before = await jobs.vacancyBreakdown();
    const [org] = await sql`select id from organizations where slug = 'helpers'`;
    const future = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const add = (slug: string, extra: { held?: boolean; demo?: boolean; posted: string }) => sql`
      insert into jobs (slug, title, organization_id, country_code, location_text, category, apply_url, apply_host, url_hash, deadline, status, held, is_demo, published_at)
      values (${slug}, 'Breakdown Copy Officer', ${org.id}, 'KE', 'Mombasa, Kenya', 'administration', ${`https://example.org/${slug}`}, 'example.org', ${`hash-${slug}`}, ${future}, 'active', ${extra.held ?? false}, ${extra.demo ?? false}, ${extra.posted})`;
    try {
      await add("bd-old", { posted: "2026-01-01" });
      await add("bd-new", { posted: "2026-01-02" }); // hides bd-old: a duplicate copy
      await add("bd-held", { posted: "2026-01-03", held: true }); // held: shows nowhere, and hides nothing
      await add("bd-demo", { posted: "2025-12-01", demo: true }); // a demo copy is its own listing (copies match only within demo or real), and the site counts it
      const v = await jobs.vacancyBreakdown();
      expect(v.listed).toBe((await jobs.siteStats()).active);
      expect(v.active).toBe(before.active + 4);
      expect(v.held).toBe(before.held + 1);
      // bd-old is hidden by bd-new; the held newest copy hides nothing.
      expect(v.duplicates).toBe(before.duplicates + 1);
      expect(v.listed).toBe(before.listed + 2);
      expect(v.pastDeadline).toBeGreaterThanOrEqual(1); // "Data Officer" closed three days ago but is still active
    } finally {
      await sql`delete from jobs where slug in ('bd-old', 'bd-new', 'bd-held', 'bd-demo')`;
    }
  });
  it("a search with no Latin letters or digits (Cyrillic, Arabic, Chinese, symbols) returns no error, by relevance too", async () => {
    for (const q of ["бухгалтер", "محاسب", "中文", "';--", ".;--"]) {
      for (const sort of ["relevance", "newest"] as const) {
        const r = await jobs.searchJobs({ q, sort });
        expect(r.total).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
