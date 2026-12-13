/**
 * Keywords of several words are phrases, and "intelligence" isn't "artificial intelligence"
 * (textCondition in src/lib/jobs.ts), against a THROWAWAY database (TEST_DATABASE_URL; tables are
 * emptied). Skipped without one.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("keyword phrases (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let jobs: typeof import("@/lib/jobs");

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate jobs, job_sources, organizations restart identity cascade");
    jobs = await import("@/lib/jobs");
    const [{ id: org }] = await sql`insert into organizations (slug, name, short_name, org_type) values ('unodc', 'United Nations Office on Drugs and Crime', 'UNODC', 'UN system') returning id`;
    const future = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const filler = " Duties include reporting to the head of office and supporting colleagues. ".repeat(3);
    const rows: [string, string][] = [
      ["Information Analyst", "Analyse information for the mission."],
      ["Information Management Analyst", "Manage data and reports."],
      ["Industrial Development Officer", `Share information with partners.${filler}Work with the economic analyst on reports.`],
      ["Criminal Intelligence Officer", "Lead intelligence analysis on organized crime."],
      ["AI Policy Specialist", "Advise on artificial intelligence governance and ethics."],
      ["Data Scientist", "Build models using artificial intelligence. Present results to senior management."],
      ["Programme Officer", "Support open source intelligence (OSINT) training for analysts."],
      ["Data Analysis Specialist", "Clean and model survey data."],
      ["Data Analytics Officer", "Build dashboards."],
      ["Data Entry Clerk", `Enter forms into the database.${filler}The reporting analyst checks the work.`],
    ];
    for (const [i, [title, text]] of rows.entries()) {
      await sql`
        insert into jobs (slug, title, organization_id, page_text, apply_url, apply_host, url_hash, deadline, status)
        values (${`p-${i}`}, ${title}, ${org}, ${text}, ${`https://example.org/p/${i}`}, 'example.org', ${`p-hash-${i}`}, ${future}, 'active')`;
    }
  });
  afterAll(async () => { await sql?.end(); });

  const titles = async (q: string) => (await jobs.searchJobs({ q }, 50)).items.map((j) => j.title).sort();

  it("finds a keyword of several words as a phrase, never its words scattered through the text", async () => {
    expect(await titles("information analyst")).toEqual(["Information Analyst", "Information Management Analyst"]);
    expect(await titles("open source intelligence")).toEqual(["Programme Officer"]);
    expect(await titles("intelligence analysis")).toEqual(["Criminal Intelligence Officer"]);
  });

  it("finds close forms of a word (analyst, analysis, analytics), in phrases and in titles", async () => {
    expect(await titles("data analyst")).toEqual(["Data Analysis Specialist", "Data Analytics Officer"]);
    expect(await titles("data analysis")).toEqual(["Data Analysis Specialist", "Data Analytics Officer"]);
    // A single word: its family in titles only ("analysis" in a title), never through running text alone.
    expect(await titles("analyst")).toEqual(expect.arrayContaining(["Data Analysis Specialist", "Data Analytics Officer", "Information Analyst"]));
    // "management" in a text is not a manager post.
    expect(await titles("manager")).not.toContain("Data Scientist");
    expect(jobs.wordFamily("analyst")).toContain("analytics");
    expect(jobs.wordFamily("developer")).toEqual(["developer"]);
  });

  it("doesn't take artificial intelligence for intelligence work", async () => {
    expect(await titles("intelligence")).toEqual(["Criminal Intelligence Officer", "Programme Officer"]);
    // Several keywords: any of them, each as above.
    // "intelligence analyst" also finds "intelligence analysis" (one family); osint finds the OSINT training.
    expect(await titles("intelligence analyst, osint")).toEqual(["Criminal Intelligence Officer", "Programme Officer"]);
  });
});
