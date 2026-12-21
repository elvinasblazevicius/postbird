/**
 * The account page's alerts and CV, in the database: "Remove" an alert can be undone (its search and name come back),
 * renaming an alert after editing it on the jobs page (signed-in browser only, own alerts only), and a replaced CV's
 * old matches aren't shown as the new CV's while it is matched again (cvMatchedJobs computedSince).
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.46" }),
  cookies: async () => ({ get: (name: string) => (name === "pb_acct" && mocks.cookie ? { value: mocks.cookie } : undefined), has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("NEXT_REDIRECT"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("account alerts and CV (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let actions: typeof import("@/app/billing-actions");
  const idle = { status: "idle" as const, message: "" };
  const fd = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  let me = { id: 0, manage_token: "" };
  let other = { id: 0, manage_token: "" };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate subscribers, saved_searches, jobs, job_sources, organizations, rate_limits restart identity cascade");
    [me] = await sql`insert into subscribers (email, status, billing_status, plan, unsubscribe_token, confirmed_at) values ('member-alerts@example.org', 'confirmed', 'active', 'premium', ${"unsub-ma-1".padEnd(24, "x")}, now()) returning id::int as id, manage_token`;
    [other] = await sql`insert into subscribers (email, status, billing_status, unsubscribe_token, confirmed_at) values ('someone@example.org', 'confirmed', 'none', ${"unsub-ma-2".padEnd(24, "x")}, now()) returning id::int as id, manage_token`;
    actions = await import("@/app/billing-actions");
  });
  afterAll(async () => { await sql?.end?.(); });

  it("Remove, then Undo: the alert comes back with its name", async () => {
    const [{ id }] = await sql`insert into saved_searches (subscriber_id, search, label, name) values (${me.id}, 'q=wash', 'WASH', 'My WASH jobs') returning id::int as id`;
    expect(await actions.removeSearchAction(idle, fd({ t: me.manage_token, id: String(id) }))).toMatchObject({ status: "success", message: "Alert removed." });
    expect(await sql`select 1 from saved_searches where subscriber_id = ${me.id}`).toHaveLength(0);
    expect(await actions.restoreSearchAction(idle, fd({ t: me.manage_token, search: "q=wash", name: "My WASH jobs" }))).toMatchObject({ status: "success" });
    expect(await sql`select search, name from saved_searches where subscriber_id = ${me.id}`).toEqual([{ search: "q=wash", name: "My WASH jobs" }]);
    // Only with the account's own link.
    expect(await actions.restoreSearchAction(idle, fd({ t: "0".repeat(64), search: "q=health", name: "" }))).toMatchObject({ status: "error" });
  });

  it("rename after editing on the jobs page: the signed-in browser's own alert only", async () => {
    const [{ id }] = await sql`select id::int as id from saved_searches where subscriber_id = ${me.id}`;
    const [{ id: theirs }] = await sql`insert into saved_searches (subscriber_id, search, label, name) values (${other.id}, 'q=logistics', 'Logistics', 'Theirs') returning id::int as id`;
    mocks.cookie = "";
    expect(await actions.renameFromJobsAction(idle, fd({ id: String(id), name: "Gender jobs" }))).toMatchObject({ status: "error", message: expect.stringContaining("Sign in") });
    mocks.cookie = me.manage_token;
    expect(await actions.renameFromJobsAction(idle, fd({ id: String(id), name: "Gender jobs" }))).toMatchObject({ status: "success", message: "Renamed to “Gender jobs”." });
    expect(await actions.renameFromJobsAction(idle, fd({ id: String(theirs), name: "Mine now" }))).toMatchObject({ status: "error" });
    expect((await sql`select name from saved_searches where id = ${theirs}`)[0].name).toBe("Theirs");
    expect((await sql`select name from saved_searches where id = ${id}`)[0].name).toBe("Gender jobs");
  });

  it("a replaced CV's old matches aren't shown while it is matched again", async () => {
    await sql`insert into organizations (slug, name, logo_checked_at) values ('cv-org', 'CV Org', now())`;
    const [job] = await sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, page_text)
      values ('old-match', 'Old Match', (select id from organizations where slug = 'cv-org'), 'https://example.org/old', 'example.org', 'hash-old-match', 'active', now(), now(), 'Text')
      returning id::int as id`;
    await sql`insert into subscriber_cvs (subscriber_id, cv_text, updated_at, ai_consent_at, matched_at) values (${me.id}, 'Old CV text', now() - interval '2 days', now() - interval '2 days', now() - interval '1 day')`;
    await sql`insert into cv_matches (subscriber_id, job_id, score, computed_at) values (${me.id}, ${job.id}, 90, now() - interval '1 day')`;
    const { saveCv, getCv } = await import("@/lib/matching/cv");
    const { matchAskedAt, matchProgress } = await import("@/lib/matching/progress");
    const { cvMatchedJobs } = await import("@/lib/jobs");
    await saveCv(me.id, `A new CV. ${"Experience in water and sanitation. ".repeat(10)}`, "new.pdf");
    const cv = (await getCv(me.id))!;
    expect(matchProgress(cv)).toBe("running");
    expect(await cvMatchedJobs(me.id, { limit: 10, minScore: 0 })).toHaveLength(1);
    expect(await cvMatchedJobs(me.id, { limit: 10, minScore: 0, computedSince: matchAskedAt(cv) })).toHaveLength(0);
  });
});
