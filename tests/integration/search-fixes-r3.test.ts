/**
 * Search fixes (audit round 3): other organizations' grades, the M&E name written out, abbreviations
 * both ways, "Best match" for words read as filters, unknown filter values, employers' standard text,
 * "Did you mean" for a word misspelled in a few titles, EU contract types and grades as search words,
 * and the calendar file of a closed vacancy. Against a THROWAWAY database (TEST_DATABASE_URL; tables
 * are emptied). Skipped without one.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("search fixes, round 3 (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let jobs: typeof import("@/lib/jobs");
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate jobs, job_sources, organizations restart identity cascade");
    jobs = await import("@/lib/jobs");
    jobs.resetSuggestionVocabulary();

    const org = async (slug: string, name: string, type: string) =>
      (await sql`insert into organizations (slug, name, short_name, org_type) values (${slug}, ${name}, ${slug.toUpperCase()}, ${type}) returning id`)[0].id;
    const undp = await org("undp", "United Nations Development Programme", "UN system");
    const ngo = await org("helpers", "Helpers International", "NGO");
    const eu = await org("eu-agency", "European Union Agency", "EU institution");
    const future = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const past = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    // The employer's standard paragraph, on every one of its pages.
    const footer = "We are committed to diversity and to including persons with a disability.";
    const rows: [string, string, number, string, string | null, string | null, string | null, number, string][] = [
      // key, title, org, category, grade, job type, page text, days ago, deadline
      ["cf", "Research Fellow", ngo, "policy-research", "CF1–CF6", null, null, 1, future],
      ["no1", "Education Officer", undp, "education", "NO-1", null, footer, 2, future],
      ["p6", "Senior Director of Studies", undp, "programme-management", "P-6", null, footer, 3, future],
      ["me", "Evaluation Specialist", undp, "monitoring-evaluation", "P-3", null, footer, 4, future],
      ["meTitle", "M&E Officer", ngo, "other", null, null, null, 5, future],
      ["hr", "HR Officer", ngo, "other", null, null, null, 6, future],
      ["hrFull", "Human Resources Officer", undp, "human-resources", null, null, footer, 7, future],
      ["adviser", "Gender Adviser", ngo, "gender", null, null, null, 8, future],
      // Consultancies: the newest don't say so in their title.
      ["c1", "Data Specialist", ngo, "data-analytics", null, "Consultancy", null, 0, future],
      ["c2", "Health Expert", ngo, "health", null, "Consultancy", null, 0, future],
      ["c3", "National Consultant", ngo, "other", null, "Consultancy", null, 9, future],
      // "disability" in its own text, not only the employer's standard paragraph.
      ["dis", "Inclusion Specialist", ngo, "other", null, null, "Supports disability inclusion in schools.", 10, future],
      ["typo", "Progamme Assistant", ngo, "administration", null, null, null, 11, future],
      ["ca", "Policy Officer", eu, "policy-research", "FG-IV", "Contract agent", null, 12, future],
      ["closed", "Closed Post", ngo, "other", null, null, null, 13, past],
      ["undp5", "Finance Associate", undp, "finance", null, null, footer, 13, future],
    ];
    // Enough other vacancies that "disability" is a rare word overall (wordCondition's FULL_TEXT_MAX_SHARE).
    for (let i = 0; i < 16; i++) rows.push([`prog${i}`, `Programme Officer ${i + 1}`, ngo, "programme-management", null, null, null, 14 + i, future]);
    for (const [i, [key, title, o, cat, grade, type, page, ago, deadline]] of rows.entries()) {
      const at = new Date(Date.now() - ago * 86_400_000 - i * 60_000);
      ids[key] = (await sql`
        insert into jobs (slug, title, organization_id, category, grade, job_type, page_text, apply_url, apply_host, url_hash, deadline, status, published_at, first_seen_at)
        values (${`f-${i}`}, ${title}, ${o}, ${cat}, ${grade}, ${type}, ${page}, ${`https://example.org/f/${i}`}, 'example.org', ${`f-hash-${i}`}, ${deadline}, 'active', ${at}, ${at})
        returning id`)[0].id;
    }
  });

  afterAll(async () => {
    await sql?.end();
  });

  const titles = async (f: Parameters<typeof jobs.searchJobs>[0]) => (await jobs.searchJobs(f, 50)).items.map((j) => j.title).sort();

  it("filters by another organization's own grade, and folds NO-1 and P-6 under their groups", async () => {
    const f = jobs.parseFilters({ grade: "CF1–CF6" });
    expect(await titles(f)).toEqual(["Research Fellow"]);
    expect(await titles(jobs.parseFilters({ grade: "NO" }))).toEqual(["Education Officer"]);
    expect(await titles(jobs.parseFilters({ grade: "P" }))).toEqual(["Evaluation Specialist", "Senior Director of Studies"]);
  });

  it("drops organizations and grades no listing has, and keeps the rest", async () => {
    const f = jobs.parseFilters({ q: "health", xorg: ["nonsense", "UNDP"], org: "helpers", grade: ["CF1–CF6", "ZZ9"] });
    const v = await jobs.validFilters(f);
    expect(v).not.toBe(f);
    expect(v.xorg).toEqual(["undp"]);
    expect(v.org).toEqual(["helpers"]);
    expect(v.grade).toEqual(["CF1–CF6"]);
    // Nothing to drop: the same object, so the page doesn't redirect.
    const ok = jobs.parseFilters({ grade: "P-3", org: "undp" });
    expect(await jobs.validFilters(ok)).toBe(ok);
    expect((await jobs.validFilters(jobs.parseFilters({ xorg: "nonsense" }))).xorg).toBeUndefined();
  });

  it("reads any page number, so one far past the end can be sent to the last page", () => {
    expect(jobs.parseFilters({ page: "99999" }).page).toBe(99999);
    expect(jobs.parseFilters({ page: "99999999999" }).page).toBe(jobs.MAX_PAGE);
    expect(jobs.parseFilters({ page: "abc" }).page).toBeUndefined();
  });

  it("finds the same vacancies for M&E and for the name written out", async () => {
    const me = await titles({ q: "m&e" });
    expect(me).toEqual(["Evaluation Specialist", "M&E Officer"]);
    for (const q of ["monitoring and evaluation", "Monitoring & Evaluation", "monitoring evaluation"]) expect(await titles({ q }), q).toEqual(me);
  });

  it("finds an abbreviated title from the name written out, and the other way round", async () => {
    expect(await titles({ q: "human resources officer" })).toEqual(["HR Officer", "Human Resources Officer"]);
    expect(await titles({ q: "hr" })).toEqual(["HR Officer", "Human Resources Officer"]);
    // Adviser and advisor are the same job.
    expect(await titles({ q: "advisor" })).toEqual(["Gender Adviser"]);
  });

  it("puts titles with a word read as a filter first in Best match", async () => {
    const r = await jobs.searchJobs({ q: "consultant" }, 50);
    expect(r.sort).toBe("relevance");
    expect(r.items.map((j) => j.title)).toEqual(["National Consultant", "Data Specialist", "Health Expert"]);
    expect(jobs.canRankByMatch({ q: "consultant" })).toBe(true);
    // Newest still works when asked for.
    expect((await jobs.searchJobs({ q: "consultant", sort: "newest" }, 50)).items[2].title).toBe("National Consultant");
  });

  it("doesn't match a word found only in an employer's standard text", async () => {
    // UNDP's five vacancies all carry the paragraph with "disability"; the NGO's vacancy is about it.
    expect(await titles({ q: "disability" })).toEqual(["Inclusion Specialist"]);
    // A word of that paragraph in a title still counts.
    expect(await titles({ q: "diversity" })).toEqual([]);
  });

  it("reads EU contract types and grades from the search words", async () => {
    expect(await titles({ q: "contract agent" })).toEqual(["Policy Officer"]);
    expect(await titles({ q: "fg iv" })).toEqual(["Policy Officer"]);
    expect(await titles({ q: "FG" })).toEqual(["Policy Officer"]);
    expect(await titles({ q: "fg4 policy" })).toEqual(["Policy Officer"]);
  });

  it("offers the usual spelling of a word misspelled in a few titles", async () => {
    expect(await titles({ q: "progamme" })).toEqual(["Progamme Assistant"]);
    jobs.resetSuggestionVocabulary();
    expect(await jobs.rareWordSuggestion("progamme")).toEqual({ q: "programme", words: ["programme"] });
    // Not for a word many titles have, nor another form of the same word.
    expect(await jobs.rareWordSuggestion("programme")).toBeNull();
    expect(await jobs.rareWordSuggestion("programmes")).toBeNull();
  });

  it("serves no calendar file for a vacancy past its closing date", async () => {
    const { GET } = await import("@/app/api/calendar/[id]/route");
    const get = (id: number) => GET(new Request(`http://localhost/api/calendar/${id}.ics`), { params: Promise.resolve({ id: `${id}.ics` }) });
    expect((await get(ids.closed)).status).toBe(404);
    expect((await get(ids.cf)).status).toBe(200);
    await sql`update jobs set status = 'expired' where id = ${ids.cf}`;
    expect((await get(ids.cf)).status).toBe(404);
    await sql`update jobs set status = 'active' where id = ${ids.cf}`;
  });
});
