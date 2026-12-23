/**
 * "Edit" an alert (replaceSavedSearch): the alert keeps its id and when it was last sent, only its own
 * account can change it, the same search changes nothing, and a search already saved merges.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("edit an alert (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let lib: typeof import("@/lib/saved-searches");
  let me = 0, other = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    ({ sql } = await import("@/lib/db"));
    lib = await import("@/lib/saved-searches");
    await sql.unsafe("truncate subscribers, saved_searches restart identity cascade");
    [{ id: me }] = await sql`insert into subscribers (email, status, billing_status, unsubscribe_token, confirmed_at) values ('editor@example.org', 'confirmed', 'active', 'edit-alert-token-0123456789a', now()) returning id::int as id`;
    [{ id: other }] = await sql`insert into subscribers (email, status, billing_status, unsubscribe_token, confirmed_at) values ('other@example.org', 'confirmed', 'none', 'edit-alert-token-0123456789b', now()) returning id::int as id`;
  });
  afterAll(async () => { await sql?.end?.(); });

  it("changes the search in place, keeping the id and the last email", async () => {
    const [{ id }] = await sql`insert into saved_searches (subscriber_id, search, label, last_sent_at) values (${me}, 'q=wash', 'WASH', now() - interval '1 day') returning id::int as id`;
    expect(await lib.replaceSavedSearch(me, id, "q=gender")).toEqual({ ok: true });
    const [row] = await sql`select id::int as id, search, last_sent_at from saved_searches where subscriber_id = ${me}`;
    expect(row.id).toBe(id);
    expect(row.search).toBe("q=gender");
    expect(row.last_sent_at).not.toBeNull();
    // The same search again: nothing to change.
    expect(await lib.replaceSavedSearch(me, id, "q=gender")).toEqual({ ok: true, unchanged: true });
  });

  it("can't touch another account's alert", async () => {
    const [{ id }] = await sql`insert into saved_searches (subscriber_id, search, label) values (${other}, 'q=logistics', 'Logistics') returning id::int as id`;
    expect(await lib.replaceSavedSearch(me, id, "q=finance")).toEqual({ ok: false, error: "gone" });
    expect((await sql`select search from saved_searches where id = ${id}`)[0].search).toBe("q=logistics");
  });

  it("merges into an alert that already has the new search", async () => {
    await sql`insert into saved_searches (subscriber_id, search, label) values (${me}, 'q=health', 'Health')`;
    const [{ id }] = await sql`select id::int as id from saved_searches where subscriber_id = ${me} and search = 'q=gender'`;
    expect(await lib.replaceSavedSearch(me, id, "q=health")).toEqual({ ok: true, merged: true });
    expect((await sql`select search from saved_searches where subscriber_id = ${me}`).map((r: { search: string }) => r.search)).toEqual(["q=health"]);
  });
});
