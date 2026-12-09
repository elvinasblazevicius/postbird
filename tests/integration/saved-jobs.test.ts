/**
 * Saved vacancies kept with the account (src/lib/saved-jobs.ts): what the browser sends is checked,
 * changes apply one by one, the progress is kept, and the list stops at MAX_SAVED_JOBS. Runs only
 * with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("saved vacancies in the account (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let lib: typeof import("@/lib/saved-jobs");
  let subId = 0;
  const job = (id: number, extra: Record<string, unknown> = {}) => ({ id, path: `/jobs/officer-${id}`, title: `Officer ${id}`, org: "UNICEF", savedAt: new Date(Date.UTC(2026, 11, 1) + id * 1000).toISOString(), ...extra });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    ({ sql } = await import("@/lib/db"));
    lib = await import("@/lib/saved-jobs");
    await sql.unsafe("truncate subscribers, saved_jobs restart identity cascade");
    [{ id: subId }] = await sql`
      insert into subscribers (email, status, wants_alerts, billing_status, unsubscribe_token, confirmed_at)
      values ('saver@example.org', 'confirmed', true, 'none', 'saver-token-0123456789', now()) returning id::int as id`;
  });
  afterAll(async () => { await sql?.end?.(); });

  it("checks what the browser sends", () => {
    expect(lib.cleanSavedJob(job(5))).toMatchObject({ id: 5, path: "/jobs/officer-5", title: "Officer 5", org: "UNICEF" });
    expect(lib.cleanSavedJob(job(5, { path: "https://evil.example/x" }))).toBeNull();
    expect(lib.cleanSavedJob(job(5, { title: "" }))).toBeNull();
    expect(lib.cleanSavedJob(job(-1))).toBeNull();
    expect(lib.cleanSavedJob(job(5, { stage: "hired" }))?.stage).toBeUndefined();
    expect(lib.cleanSavedJob(job(5, { stage: "applied", stageAt: "2026-12-05T10:00:00Z" }))).toMatchObject({ stage: "applied", stageAt: "2026-12-05T10:00:00.000Z" });
  });

  it("adds, updates the progress of and removes vacancies, newest saved first", async () => {
    let list = await lib.changeSavedJobs(subId, [lib.cleanSavedJob(job(1))!, lib.cleanSavedJob(job(2))!], []);
    expect(list.map((j) => j.id)).toEqual([2, 1]);
    list = await lib.changeSavedJobs(subId, [lib.cleanSavedJob(job(1, { stage: "interview", stageAt: "2026-12-06T09:00:00Z" }))!], []);
    expect(list.find((j) => j.id === 1)).toMatchObject({ stage: "interview" });
    list = await lib.changeSavedJobs(subId, [], [2]);
    expect(list.map((j) => j.id)).toEqual([1]);
  });

  it("keeps at most MAX_SAVED_JOBS, while changes to saved ones still apply", async () => {
    const many = Array.from({ length: lib.MAX_SAVED_JOBS + 5 }, (_, i) => lib.cleanSavedJob(job(100 + i))!);
    const list = await lib.changeSavedJobs(subId, many, []);
    expect(list).toHaveLength(lib.MAX_SAVED_JOBS);
    const changed = await lib.changeSavedJobs(subId, [lib.cleanSavedJob(job(1, { stage: "offer" }))!], []);
    expect(changed.find((j) => j.id === 1)?.stage).toBe("offer");
  });
});
