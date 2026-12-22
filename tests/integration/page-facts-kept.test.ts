/**
 * A vacancy's page read again keeps what an earlier reading (or the AI, asked once per vacancy) found, and stores the
 * employer's text. Needs TEST_DATABASE_URL (a throwaway database).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("reading a vacancy's page again (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    await sql`alter table jobs add column if not exists page_html text`;
    await sql`delete from jobs where slug = 'kept-facts'`;
  });
  afterAll(async () => { await sql`delete from jobs where slug = 'kept-facts'`; await sql.end(); });

  it("keeps the date, place and grade it doesn't find again", async () => {
    const [{ id }] = await sql`
      insert into jobs (slug, title, apply_url, apply_host, url_hash, status, page_deadline, page_grade, page_country_code, page_city, ai_checked_at)
      values ('kept-facts', 'Officer', 'https://example.org/k', 'example.org', 'hash-kept', 'active', current_date + 20, 'P-3', 'KE', 'Nairobi', now()) returning id::int as id`;
    const { save, emptyEnrichResult } = await import("@/lib/feeds/enrich");
    const { EMPTY_FACTS } = await import("@/lib/feeds/vacancy-page");
    const job = { id, title: "Officer", apply_url: "https://example.org/k", apply_host: "example.org", deadline: null, country_code: null, location_text: null, job_type: null, grade: null, min_experience_years: null, languages: null, page_attempts: 0, description_html: null, ai_checked_at: new Date(), organization_id: null };
    await save(job, "ok", { ...EMPTY_FACTS, jobType: "Temporary", via: "text" }, emptyEnrichResult(), { text: "The text", html: "<p>The text</p>" });
    const [r] = await sql`select page_deadline is not null as d, page_grade, page_country_code, page_city, page_job_type, page_html from jobs where id = ${id}`;
    expect(r).toMatchObject({ d: true, page_grade: "P-3", page_country_code: "KE", page_city: "Nairobi", page_job_type: "Temporary", page_html: "<p>The text</p>" });
  });
});
