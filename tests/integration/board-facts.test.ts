/**
 * Facts from a job board's listing page fill only what a vacancy lacks, survive a re-import, and give way to
 * the employer's own page when it can be read; listings without an employer are held until they have one.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("board facts and held listings (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let org: number;
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate jobs, job_sources, organizations, board_links restart identity cascade");
    [{ id: org }] = await sql`insert into organizations (slug, name, org_type) values ('irc', 'International Rescue Committee', 'NGO') returning id`;
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("the employer's page replaces a closing date, grade and place a board gave, and fills what is empty", async () => {
    const board = { deadline: day(10), countryCode: "BD", city: "Dhaka", locationText: "Dhaka, Bangladesh", jobType: null, grade: "SC-4", experienceYears: null, languages: null };
    const [{ id }] = await sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, deadline, grade, country_code, city, location_text, board_facts)
      values ('fc', 'Field Coordinator', ${org}, 'https://rescue.example.org/job/1', 'rescue.example.org', 'bf-1', 'active', ${day(10)}, 'SC-4', 'BD', 'Dhaka', 'Dhaka, Bangladesh', ${sql.json(board)})
      returning id::int`;
    const { _internal } = await import("@/lib/feeds/enrich");
    const r = { filled: { deadline: 0, place: 0, jobType: 0, grade: 0, experience: 0, languages: 0 } } as Parameters<typeof _internal.save>[3];
    const job = { id, title: "Field Coordinator", apply_url: "https://rescue.example.org/job/1", apply_host: "rescue.example.org", deadline: day(10), country_code: "BD", location_text: "Dhaka, Bangladesh",
      job_type: null, grade: "SC-4", min_experience_years: null, languages: null, page_attempts: 0, description_html: null, ai_checked_at: null, organization_id: org };
    await _internal.save(job, "ok", { deadline: day(9), countryCode: "BD", city: "Cox's Bazar", locationText: "Cox's Bazar, Bangladesh", jobType: "Fixed-term", grade: "SC-5", experienceYears: 3, languages: null, via: "jsonld" }, r);
    const [j] = await sql`select deadline::text as deadline, grade, city, job_type, min_experience_years from jobs where id = ${id}`;
    expect(j).toEqual({ deadline: day(9), grade: "SC-5", city: "Cox's Bazar", job_type: "Fixed-term", min_experience_years: 3 });
  });

  it("a feed's own facts are not replaced", async () => {
    const [{ id }] = await sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, deadline, grade, country_code, location_text)
      values ('own', 'Officer', ${org}, 'https://rescue.example.org/job/2', 'rescue.example.org', 'bf-2', 'active', ${day(12)}, 'P-3', 'KE', 'Nairobi, Kenya')
      returning id::int`;
    const { _internal } = await import("@/lib/feeds/enrich");
    const r = { filled: { deadline: 0, place: 0, jobType: 0, grade: 0, experience: 0, languages: 0 } } as Parameters<typeof _internal.save>[3];
    await _internal.save({ id, title: "Officer", apply_url: "", apply_host: "", deadline: day(12), country_code: "KE", location_text: "Nairobi, Kenya", job_type: null, grade: "P-3", min_experience_years: null, languages: null, page_attempts: 0, description_html: null, ai_checked_at: null, organization_id: org },
      "ok", { deadline: day(5), countryCode: "UG", city: "Kampala", locationText: "Kampala, Uganda", jobType: null, grade: "P-4", experienceYears: null, languages: null, via: "jsonld" }, r);
    const [j] = await sql`select deadline::text as deadline, grade, country_code from jobs where id = ${id}`;
    expect(j).toEqual({ deadline: day(12), grade: "P-3", country_code: "KE" });
  });

  it("holds a listing without an employer, and lists it again once it has one", async () => {
    const [{ id }] = await sql`
      insert into jobs (slug, title, apply_url, apply_host, url_hash, status, deadline, country_code, held)
      values ('noorg', 'Supervision Officer', 'https://x.example.org/1', 'x.example.org', 'bf-3', 'active', ${day(20)}, 'FR', false) returning id::int`;
    const { markListed } = await import("@/lib/feeds/sync");
    await markListed();
    expect((await sql`select held from jobs where id = ${id}`)[0].held).toBe(true);
    await sql`update jobs set organization_id = ${org} where id = ${id}`;
    await markListed();
    expect((await sql`select held from jobs where id = ${id}`)[0].held).toBe(false);
  });
});
