/**
 * The owner's own visits (src/lib/analytics.ts): once the owner's browser is seen on a connection,
 * that day's visits from the connection are removed and later ones aren't recorded, so the owner's
 * phone on the same Wi-Fi is left out too. Other connections still count.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (the events table is emptied).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const req = vi.hoisted(() => {
  process.env.ANALYTICS_SALT = "test-salt-for-owner-marker";
  return { ip: "198.51.100.7", cookie: "" };
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": req.ip, cookie: req.cookie, "user-agent": "Mozilla/5.0 test" }) }));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("leaving out the owner's connection (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let lib: typeof import("@/lib/analytics");
  let owner = "";
  const count = async () => (await sql`select count(*)::int as n from events`)[0].n as number;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    ({ sql } = await import("@/lib/db"));
    lib = await import("@/lib/analytics");
    owner = `pb_owner=${(await import("@/lib/owner-sign")).signedOwnerValue()}`;
    await sql.unsafe("truncate events, owner_networks");
  });
  afterAll(async () => { await sql?.end?.(); });

  it("removes and then skips visits from the owner's connection, and keeps others", async () => {
    // The owner's phone on home Wi-Fi visits before the owner's own browser is seen.
    req.ip = "198.51.100.7"; req.cookie = "";
    await lib.recordEvent({ type: "pageview", path: "/", visitor: "phone" });
    // A real visitor elsewhere.
    req.ip = "203.0.113.50";
    await lib.recordEvent({ type: "pageview", path: "/", visitor: "someone" });
    expect(await count()).toBe(2);

    // The owner opens the site in a browser carrying the owner cookie, on the home Wi-Fi.
    req.ip = "198.51.100.7"; req.cookie = owner;
    await lib.registerOwnerNetwork();
    expect((await sql`select visitor from events`).map((r: { visitor: string }) => r.visitor)).toEqual(["someone"]);

    // Later the phone visits again on the same Wi-Fi: not recorded; the owner's browser itself never is.
    req.cookie = "";
    await lib.recordEvent({ type: "job_view", path: "/jobs/x", visitor: "phone" });
    req.cookie = owner;
    await lib.recordEvent({ type: "pageview", path: "/", visitor: "laptop" });
    // A real visitor still counts.
    req.ip = "203.0.113.51"; req.cookie = "";
    await lib.recordEvent({ type: "pageview", path: "/", visitor: "another" });
    expect((await sql`select visitor from events order by id`).map((r: { visitor: string }) => r.visitor)).toEqual(["someone", "another"]);
  });

  it("does nothing for a browser without the signed owner marker (a hand-set pb_owner=1 included)", async () => {
    req.ip = "203.0.113.60"; req.cookie = "pb_owner=1";
    await lib.recordEvent({ type: "pageview", path: "/", visitor: "v" });
    await lib.registerOwnerNetwork();
    expect((await sql`select count(*)::int as n from owner_networks where seen_at > now() - interval '1 minute'`)[0].n).toBe(1);
    expect((await sql`select count(*)::int as n from events where visitor = 'v'`)[0].n).toBe(1);
  });
});
