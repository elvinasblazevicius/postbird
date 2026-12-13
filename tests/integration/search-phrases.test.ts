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
      ["Driver", "Drive staff to meetings. Basic data analysis skills are an asset."],
      ["Information Management Officer", "Run the information management system."],
      ["Programmer", "Write code for the programme team."],
      ["Ethics Adviser", "Review artificial intelligence analytics tools for bias."],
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
    // "intelligence analyst" (a family) still never means artificial intelligence.
    expect(await titles("intelligence analyst")).not.toContain("Ethics Adviser");
  });

  it("finds close forms of a word (analyst, analysis, analytics), in phrases and in titles", async () => {
    expect(await titles("data analyst")).toEqual(["Data Analysis Specialist", "Data Analytics Officer"]);
    // The exact phrase still counts anywhere, as before ("data analysis" in the driver's text).
    expect(await titles("data analysis")).toEqual(["Data Analysis Specialist", "Data Analytics Officer", "Driver"]);
    // A single word: its family in titles only ("analysis" in a title), never through running text alone.
    expect(await titles("analyst")).toEqual(expect.arrayContaining(["Data Analysis Specialist", "Data Analytics Officer", "Information Analyst"]));
    // Other forms count in titles only: "data analysis" listed as a skill isn't a data analyst post.
    expect(await titles("data analyst")).not.toContain("Driver");
    // "management" in a text or title is not a manager post (the family is one way: management → manager).
    expect(await titles("manager")).not.toContain("Data Scientist");
    expect(await titles("manager")).not.toContain("Information Management Officer");
    // "In job titles only": the family's other forms are whole words ("programme" finds "program", never "Programmer").
    expect((await jobs.searchJobs({ q: "programme", intitle: true }, 50)).items.map((j) => j.title)).not.toContain("Programmer");
    expect(jobs.wordFamily("analyst")).toContain("analytics");
    expect(jobs.wordFamily("developer")).toEqual(["developer"]);
  });

  it("doesn't take artificial intelligence for intelligence work", async () => {
    expect(await titles("intelligence")).toEqual(["Criminal Intelligence Officer", "Programme Officer"]);
    // Several keywords: any of them, each as above.
    expect(await titles("intelligence analyst, osint")).toEqual(["Programme Officer"]);
  });
});
