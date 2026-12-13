/**
 * What a second reading of a vacancy's page may change (review, high 3 and medium 6), against a
 * THROWAWAY database (TEST_DATABASE_URL; tables are emptied). Skipped without one.
 *  - A re-read adds to or corrects the page's facts and never blanks them: after a failed re-read,
 *    or one that finds less (a value the AI had found is not asked for twice), the next import
 *    still has the place, contract type, grade and closing date to fall back on.
 *  - A listing hidden because its page said "filled" while its closing date was ahead is listed
 *    again when a later reading no longer finds the statement.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DueJob, EnrichResult } from "@/lib/feeds/enrich";
import type { PageFacts } from "@/lib/feeds/vacancy-page";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("re-reading a vacancy's page (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let enrich: typeof import("@/lib/feeds/enrich");
  let sync: typeof import("@/lib/feeds/sync");
  let id = 0;
  const soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  const counters = (): EnrichResult => ({ checked: 0, withFacts: 0, nothing: 0, blocked: 0, errors: 0, skipped: 0, refused: 0, rendered: 0, renderedWithFacts: 0, ai: { asked: 0, filled: 0, rejected: 0, tokensIn: 0, tokensOut: 0, why: {} }, filled: { deadline: 0, place: 0, jobType: 0, grade: 0, experience: 0, languages: 0 }, via: {} });
  const due = async (): Promise<DueJob> => (await sql`
    select id::int as id, title, apply_url, apply_host, deadline::text as deadline, country_code, location_text, job_type, grade, min_experience_years, languages, page_attempts, description_html, ai_checked_at, organization_id::int as organization_id,
           coalesce(published_at, first_seen_at)::date::text as since from jobs where id = ${id}`)[0];
  const row = async () => (await sql`select * from jobs where id = ${id}`)[0];
  const facts = (over: Partial<PageFacts>): PageFacts => ({ deadline: null, countryCode: null, city: null, locationText: null, jobType: null, grade: null, experienceYears: null, languages: null, via: "text", ...over });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    enrich = await import("@/lib/feeds/enrich");
    sync = await import("@/lib/feeds/sync");
  });

  beforeEach(async () => {
    await sql.unsafe("truncate jobs, job_sources, organizations restart identity cascade");
    // A listing whose feed gives a title and a link only; an earlier reading of its page (and the AI) found the rest.
    const [r] = await sql`
      insert into jobs (slug, title, apply_url, apply_host, url_hash, published_at, deadline, country_code, city, location_text, job_type, grade, min_experience_years, languages,
                        page_checked_at, page_attempts, page_result, page_deadline, page_country_code, page_city, page_location_text, page_job_type, page_grade, page_experience_years, page_languages, ai_checked_at)
      values ('records-officer', 'Records Officer', 'https://jobs.example.org/job/9001', 'jobs.example.org', 'hash-9001', now() - interval '5 days', ${soon}, 'KE', 'Nairobi', 'Nairobi, Kenya', 'Fixed-term', 'P-3', 5, array['French'],
              now() - interval '10 days', 1, 'ok', ${soon}, 'KE', 'Nairobi', 'Nairobi, Kenya', 'Fixed-term', 'P-3', 5, array['French'], now() - interval '10 days')
      returning id`;
    id = Number(r.id);
  });

  const kept = { page_country_code: "KE", page_city: "Nairobi", page_location_text: "Nairobi, Kenya", page_job_type: "Fixed-term", page_grade: "P-3", page_experience_years: 5, page_languages: ["French"] };

  it("a failed re-read keeps every fact an earlier reading found, so the next import keeps them too", async () => {
    await enrich.save(await due(), "error", null, counters());
    const after = await row();
    expect(after).toMatchObject({ ...kept, page_result: "error", page_attempts: 2 });
    expect(String(after.page_deadline.toISOString?.() ?? after.page_deadline).slice(0, 10)).toBe(soon);
    // The import's fallback for a feed item that carries none of these.
    const bare = { deadline: null, countryCode: null, city: null, locationText: null, jobType: null, grade: null, minExperienceYears: null, languages: null } as unknown as Parameters<typeof sync.withPageFacts>[0];
    expect(sync.withPageFacts(bare, { ...after, page_deadline: soon })).toMatchObject({ deadline: soon, countryCode: "KE", city: "Nairobi", locationText: "Nairobi, Kenya", jobType: "Fixed-term", grade: "P-3", minExperienceYears: 5, languages: ["French"] });
  });

  it("a successful re-read that finds less (the grade and contract type came from the AI, which is not asked twice) keeps them, and corrects what it does find", async () => {
    const later = new Date(Date.now() + 25 * 86_400_000).toISOString().slice(0, 10);
    await enrich.save(await due(), "ok", facts({ deadline: later, countryCode: "KE", city: "Mombasa", locationText: "Mombasa, Kenya" }), counters(), "The page's text.");
    const after = await row();
    expect(after).toMatchObject({ page_country_code: "KE", page_city: "Mombasa", page_location_text: "Mombasa, Kenya", page_job_type: "Fixed-term", page_grade: "P-3", page_experience_years: 5, page_languages: ["French"], page_result: "ok" });
    expect(String(after.page_deadline.toISOString?.() ?? after.page_deadline).slice(0, 10)).toBe(later);
    // The listing's own fields, already filled, are not overwritten.
    expect(after).toMatchObject({ city: "Nairobi", job_type: "Fixed-term", grade: "P-3" });
  });

  it("a closing date before the day the vacancy was published is not stored, and a placeholder is not a place", async () => {
    await sql`update jobs set deadline = null, page_deadline = null, country_code = null, city = null, location_text = null, page_country_code = null, page_city = null, page_location_text = null where id = ${id}`;
    const before = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
    await enrich.save(await due(), "ok", facts({ deadline: before, countryCode: "US", city: "Off Site", locationText: "Off Site", grade: "P-4" }), counters());
    expect(await row()).toMatchObject({ deadline: null, page_deadline: null, country_code: null, city: null, location_text: null, page_country_code: null, page_location_text: null, status: "active" });
  });

  it("review, medium 6: a listing hidden because its page said 'filled' is listed again when the page no longer says so", async () => {
    expect(await enrich.recordLiveness(id, "stated")).toBe(false);
    expect(await row()).toMatchObject({ status: "archived", live_result: "stated" });
    // Nothing could be read: it stays hidden, and stays marked for another look.
    expect(await enrich.recordLiveness(id, "unknown")).toBe(false);
    expect(await row()).toMatchObject({ status: "archived", live_result: "stated" });
    // The page is back without the statement.
    expect(await enrich.recordLiveness(id, "open")).toBe(true);
    expect(await row()).toMatchObject({ status: "active", live_result: "open" });
  });

  it("a page that is gone closes for good; an open listing stays open; a passed closing date is not reopened", async () => {
    expect(await enrich.recordLiveness(id, "open")).toBe(false);
    expect(await row()).toMatchObject({ status: "active", live_result: "open" });
    await enrich.recordLiveness(id, "closed");
    expect(await row()).toMatchObject({ status: "archived", live_result: "closed" });
    expect(await enrich.recordLiveness(id, "open")).toBe(false);
    expect((await row()).status).toBe("archived");
    await sql`update jobs set status = 'archived', live_result = 'stated', deadline = current_date - 2 where id = ${id}`;
    expect(await enrich.recordLiveness(id, "open")).toBe(false);
    expect((await row()).status).toBe("archived");
  });
});
