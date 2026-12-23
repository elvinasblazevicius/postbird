/**
 * "Stop emails for this search": one saved search is removed from the unsubscribe page and the
 * others stay; the last one can't be removed this way (that is Unsubscribe). Runs only with
 * TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/cache")>()), revalidatePath: () => {} }));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("stop one search (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let actions: typeof import("@/app/actions");
  const TOKEN = "stop-search-token-0123456789";
  let ids: number[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    ({ sql } = await import("@/lib/db"));
    actions = await import("@/app/actions");
    await sql.unsafe("truncate subscribers, saved_searches restart identity cascade");
    const [{ id }] = await sql`
      insert into subscribers (email, status, wants_alerts, weekly_email, billing_status, unsubscribe_token, confirmed_at, free_search_limit)
      values ('two-searches@example.org', 'confirmed', true, true, 'none', ${TOKEN}, now(), 2) returning id::int as id`;
    ids = (await sql`insert into saved_searches (subscriber_id, search, label) values (${id}, 'q=wash', 'WASH'), (${id}, 'q=gender', 'Gender') returning id::int as id`).map((r: { id: number }) => r.id);
  });
  afterAll(async () => { await sql?.end?.(); });

  const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  const idle = { status: "idle" as const, message: "" };

  it("stops one search and keeps the other", async () => {
    const r = await actions.stopSearchAction(idle, form({ token: TOKEN, id: String(ids[0]) }));
    expect(r.status).toBe("success");
    expect((await sql`select label from saved_searches order by id`).map((s: { label: string }) => s.label)).toEqual(["Gender"]);
    // Clicking again is harmless.
    expect((await actions.stopSearchAction(idle, form({ token: TOKEN, id: String(ids[0]) }))).message).toBe("That search is already stopped.");
  });

  it("won't remove the last search (Unsubscribe does that)", async () => {
    const r = await actions.stopSearchAction(idle, form({ token: TOKEN, id: String(ids[1]) }));
    expect(r.status).toBe("error");
    expect((await sql`select count(*)::int as n from saved_searches`)[0].n).toBe(1);
  });

  it("needs a valid link", async () => {
    expect((await actions.stopSearchAction(idle, form({ token: "not-a-real-token-0000000", id: String(ids[1]) }))).status).toBe("error");
  });
});
