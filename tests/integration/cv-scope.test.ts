/**
 * Which vacancies a member's CV is matched against (cvMatchScope in src/lib/jobs.ts): the places of their
 * saved searches, Hide choices every search makes, and no local-only posts outside a country a search names.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("CV match scope (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe(`truncate jobs, job_sources, organizations restart identity cascade`);
    const add = (slug: string, country: string | null, extra: { grade?: string; local?: boolean; type?: string; location?: string } = {}) => sql`
      insert into jobs (slug, title, apply_url, apply_host, url_hash, status, first_seen_at, country_code, grade, local_only, job_type, location_text)
      values (${slug}, ${slug}, ${`https://example.org/${slug}`}, 'example.org', ${`h-${slug}`}, 'active', now(), ${country},
              ${extra.grade ?? null}, ${extra.local ?? null}, ${extra.type ?? null}, ${extra.location ?? null})`;
    await add("geneva-p3", "CH", { grade: "P-3" });
    await add("brussels-consultant", "BE", { type: "Consultancy" });
    await add("kabul-p3", "AF", { grade: "P-3" });
    await add("kabul-national", "AF", { grade: "NO-B" });
    await add("hawassa-unv", "ET", { local: true });
    await add("vilnius-national", "LT", { grade: "G-5" });
    await add("home-based", null, { location: "Home Based" });
    await add("nairobi-p3", "KE", { grade: "P-3" });
    await add("nairobi-national", "KE", { grade: "NO-B" });
  });

  afterAll(async () => {
    await sql?.end();
  });

  async function inScope(searches: string[], anywhere = false): Promise<string[]> {
    const { cvMatchScope, filtersFromQuery } = await import("@/lib/jobs");
    const cond = cvMatchScope(searches.map(filtersFromQuery), anywhere);
    const rows = await sql`select j.slug from jobs j where ${cond} order by j.slug`;
    return rows.map((r: { slug: string }) => r.slug);
  }

  it("keeps CV matches in the places of the saved searches, leaving local-only posts out", async () => {
    expect(await inScope(["q=data&region=europe"])).toEqual(["brussels-consultant", "geneva-p3"]);
  });

  it("a search without a place doesn't widen the places of the others", async () => {
    expect(await inScope(["q=data&region=europe", "category=protection"])).toEqual(["brussels-consultant", "geneva-p3"]);
  });

  it("is worldwide without any place, or with 'anywhere', but never shows local-only posts elsewhere", async () => {
    expect(await inScope(["q=data"])).toEqual(["brussels-consultant", "geneva-p3", "home-based", "kabul-p3", "nairobi-p3"]);
    expect(await inScope(["q=data&region=europe"], true)).toEqual(["brussels-consultant", "geneva-p3", "home-based", "kabul-p3", "nairobi-p3"]);
    expect(await inScope([])).toEqual(["brussels-consultant", "geneva-p3", "home-based", "kabul-p3", "nairobi-p3"]);
  });

  it("keeps local-only posts in a country a search names by name", async () => {
    expect(await inScope(["q=data&country=lithuania"])).toEqual(["vilnius-national"]);
  });

  it("reads a place typed as a search word, as the alerts do", async () => {
    expect(await inScope(["q=data officer kenya"])).toEqual(["nairobi-national", "nairobi-p3"]);
  });

  it("adds remote posts when a search asks for remote only", async () => {
    expect(await inScope(["q=data&region=europe", "q=data&remote=1"])).toEqual(["brussels-consultant", "geneva-p3", "home-based"]);
  });

  it("follows a Hide choice only when every search makes it", async () => {
    expect(await inScope(["region=europe&hideconsult=1"])).toEqual(["geneva-p3"]);
    expect(await inScope(["region=europe&hideconsult=1", "region=europe"])).toEqual(["brussels-consultant", "geneva-p3"]);
  });
});
