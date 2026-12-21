/**
 * Deleting an account: "Delete my account" on the account page (deleteAccountAction) and "Delete account" in
 * Admin → Subscribers (adminDeleteAccountAction), both through src/lib/delete-account.ts. A running paid plan is
 * refused (also one already set to end), a free account, a free plan given by the owner and an ended plan are
 * deleted with everything kept for them (every table that references subscribers cascades), feedback keeps its
 * message without the address, an address that had a plan leaves a trial marker, and an ops event without the
 * address is recorded. Only with the account's own link, the tick box and (admin) an admin session.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ redirectedTo: null as string | null, deletedCookies: [] as string[], admin: true }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.44" }),
  cookies: async () => ({ get: () => undefined, has: () => false, set: () => undefined, delete: (name: string) => { mocks.deletedCookies.push(name); } }),
}));
// redirect() ends the action by throwing, as in Next.
vi.mock("next/navigation", () => ({ redirect: (url: string) => { mocks.redirectedTo = url; throw new Error("NEXT_REDIRECT"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("@/app/admin/guard", () => ({
  requireAdmin: async () => { if (!mocks.admin) { mocks.redirectedTo = "/admin/login"; throw new Error("NEXT_REDIRECT"); } },
}));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("deleting an account (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let member: typeof import("@/app/delete-account-actions");
  let admin: typeof import("@/app/admin/actions");
  let markers: typeof import("@/lib/billing/trial-markers");
  let lib: typeof import("@/lib/delete-account");
  const idle = { status: "idle" as const, message: "" };
  const fd = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  let seq = 0;
  type Sub = { id: number; manage_token: string; email: string };
  /** A confirmed subscriber; `extra` sets billing columns. */
  const sub = async (email: string, extra: Record<string, unknown> = {}): Promise<Sub> => {
    const [row] = await sql`
      insert into subscribers (email, status, confirmed_at, wants_alerts, frequency, billing_status, unsubscribe_token)
      values (${email}, 'confirmed', now(), true, 'daily', 'none', ${`unsub-del-${++seq}`.padEnd(24, "x")})
      returning id::int as id, manage_token, email`;
    if (Object.keys(extra).length) await sql`update subscribers set ${sql(extra)} where id = ${row.id}`;
    return row;
  };
  const exists = async (id: number) => (await sql`select 1 from subscribers where id = ${id}`).length === 1;
  /** Fills every kind of row kept with an account. */
  const fill = async (s: Sub) => {
    await sql`insert into saved_searches (subscriber_id, search, label, name) values (${s.id}, 'q=data', '“data”', 'My data alert')`;
    await sql`insert into saved_jobs (subscriber_id, job_id, path, title, stage) values (${s.id}, 424242, '/jobs/424242', 'Data analyst', 'applied')`;
    await sql`insert into subscriber_cvs (subscriber_id, cv_text) values (${s.id}, 'A long CV text')`;
    await sql`insert into sign_in_links (hash, subscriber_id, expires_at) values (${`h-${s.id}`.padEnd(64, "0")}, ${s.id}, now() + interval '1 day')`;
    await sql`insert into checkout_links (token_hash, subscriber_id, plan, expires_at) values (${`c-${s.id}`.padEnd(64, "0")}, ${s.id}, 'quarterly', now() + interval '1 day')`;
    await sql`insert into paddle_checkouts (ref, subscriber_id, plan) values (${`ref-del-${s.id}`}, ${s.id}, 'quarterly')`;
    await sql`insert into feedback (kind, message, email, page) values ('contact', 'Hello from me', ${s.email.toUpperCase()}, '/contact')`;
  };
  /** Rows left for this subscriber in every table that references subscribers. */
  const leftovers = async (id: number) => {
    const fks = await sql`select conrelid::regclass::text as t, a.attname as col from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] where c.confrelid = 'subscribers'::regclass and c.contype = 'f'`;
    let n = 0;
    for (const fk of fks) n += (await sql`select count(*)::int as n from ${sql(fk.t)} where ${sql(fk.col)} = ${id}`)[0].n;
    return n;
  };
  const opsMessages = async () => (await sql`select message from ops_events where source = 'accounts' and resolved_at is null`).map((r: { message: string }) => r.message);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    process.env.ANALYTICS_SALT = "test-analytics-salt-0123456789";
    vi.stubGlobal("fetch", async (url: string | URL) => { throw new Error(`unexpected fetch in test: ${url}`); });
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate subscribers, saved_searches, feedback, ops_events, trial_markers, rate_limits restart identity cascade");
    member = await import("@/app/delete-account-actions");
    admin = await import("@/app/admin/actions");
    markers = await import("@/lib/billing/trial-markers");
    lib = await import("@/lib/delete-account");
  });

  beforeEach(async () => {
    mocks.redirectedTo = null;
    mocks.deletedCookies = [];
    mocks.admin = true;
    // The member action's limit is per connection, and every test here comes from the same one.
    await sql`delete from rate_limits`;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql?.end();
  });

  it("every table that references subscribers deletes its rows with the subscriber", async () => {
    const rules = await sql`select conrelid::regclass::text as t, confdeltype from pg_constraint where confrelid = 'subscribers'::regclass and contype = 'f'`;
    expect(rules.length).toBeGreaterThan(10);
    expect(rules.filter((r: { confdeltype: string }) => r.confdeltype !== "c")).toEqual([]);
  });

  it("member: deletes a free account with everything kept for it, signs the browser out and opens the confirmation page", async () => {
    const me = await sub("free-member@example.org");
    const other = await sub("someone-else@example.org");
    await fill(me);
    await fill(other);
    await expect(member.deleteAccountAction(idle, fd({ t: me.manage_token, confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirectedTo).toBe("/account/deleted");
    expect(mocks.deletedCookies.sort()).toEqual(["pb_acct", "pb_in"]);
    expect(await exists(me.id)).toBe(false);
    expect(await leftovers(me.id)).toBe(0);
    // The message stays, without the address; someone else's is untouched.
    const fb = await sql`select message, email from feedback order by id`;
    expect(fb.map((r: { email: string | null }) => r.email)).toEqual([null, "SOMEONE-ELSE@EXAMPLE.ORG"]);
    // Nothing else was deleted.
    expect(await exists(other.id)).toBe(true);
    expect(await leftovers(other.id)).toBeGreaterThanOrEqual(6);
    // No plan ever: no trial marker. The ops event never holds the address.
    expect(await markers.hasTrialMarker(me.email)).toBe(false);
    // A routine deletion isn't an error to look at (only a missing trial marker is), and nothing holds the address.
    const ops = await opsMessages();
    expect(ops).toEqual([]);
  });

  it("member: needs the tick box and the account's own link", async () => {
    const me = await sub("careful@example.org");
    expect(await member.deleteAccountAction(idle, fd({ t: me.manage_token }))).toMatchObject({ status: "error", message: expect.stringContaining("Tick the box") });
    expect(await member.deleteAccountAction(idle, fd({ t: "0".repeat(64), confirm: "on" }))).toMatchObject({ status: "error", message: expect.stringContaining("no longer signed in") });
    expect(await member.deleteAccountAction(idle, fd({ t: "not-a-token", confirm: "on" }))).toMatchObject({ status: "error" });
    expect(await exists(me.id)).toBe(true);
    expect(mocks.redirectedTo).toBeNull();
    expect(mocks.deletedCookies).toEqual([]);
  });

  it("member: refuses while a paid plan runs, also a trial or plan already set to end", async () => {
    const future = new Date(Date.now() + 5 * 86_400_000);
    const cases = [
      { billing_status: "active", paddle_subscription_id: "sub_del_active00001", current_period_end: future },
      { billing_status: "trialing", paddle_subscription_id: "sub_del_trial000001", trial_ends_at: future, cancel_at: future },
      { billing_status: "active", paddle_subscription_id: "sub_del_ending00001", current_period_end: future, cancel_at: future },
      { billing_status: "past_due", paddle_subscription_id: "sub_del_pastdue0001" },
      { billing_status: "paused", paddle_subscription_id: "sub_del_paused00001" },
    ];
    for (const [i, extra] of cases.entries()) {
      const me = await sub(`paying-${i}@example.org`, extra);
      await fill(me);
      const before = await leftovers(me.id);
      expect(await member.deleteAccountAction(idle, fd({ t: me.manage_token, confirm: "on" }))).toEqual({ status: "error", message: lib.CANCEL_FIRST });
      expect(await exists(me.id)).toBe(true);
      expect(await leftovers(me.id)).toBe(before);
    }
    expect(mocks.redirectedTo).toBeNull();
    expect(mocks.deletedCookies).toEqual([]);
  });

  it("member: refuses while a payment page is open or just completed (its plan could start with no account)", async () => {
    const open = await sub("open-page@example.org");
    await sql`insert into paddle_checkouts (ref, subscriber_id, plan, stripe_session_id) values ('ref-del-open', ${open.id}, 'monthly', 'cs_test_delOpenPage0001')`;
    expect(await member.deleteAccountAction(idle, fd({ t: open.manage_token, confirm: "on" }))).toEqual({ status: "error", message: lib.CHECKOUT_PENDING });
    expect(await exists(open.id)).toBe(true);
    const done = await sub("done-page@example.org");
    await sql`insert into paddle_checkouts (ref, subscriber_id, plan, completed_at) values ('ref-del-done', ${done.id}, 'monthly', now() - interval '2 minutes')`;
    expect(await member.deleteAccountAction(idle, fd({ t: done.manage_token, confirm: "on" }))).toEqual({ status: "error", message: lib.CHECKOUT_PENDING });
    expect(await exists(done.id)).toBe(true);
    // An old page (closed by now) doesn't stop it.
    await sql`update paddle_checkouts set created_at = now() - interval '3 hours', completed_at = null, stripe_session_id = 'cs_test_delOldPage00001' where ref = 'ref-del-done'`;
    expect(await lib.deleteAccount(done.id, "member")).toBe("deleted");
  });

  it("keeps a cancel still to be confirmed by Stripe (without the account), so the daily retry isn't lost", async () => {
    const held = await sub("held-back@example.org");
    await sql`insert into billing_flags (subscription_id, kind, subscriber_id, detail) values ('sub_del_heldback0001', 'trial_blocked', ${held.id}, 'Second free trial: canceling')`;
    await sql`insert into billing_flags (subscription_id, kind, subscriber_id, detail, cancel_done_at) values ('sub_del_helddone0001', 'trial_blocked', ${held.id}, 'Canceled', now())`;
    expect(await lib.deleteAccount(held.id, "member")).toBe("deleted");
    const flags = await sql`select subscription_id, subscriber_id from billing_flags where subscription_id like 'sub_del_held%' order by subscription_id`;
    expect(flags).toEqual([{ subscription_id: "sub_del_heldback0001", subscriber_id: null }]);
  });

  it("member: deletes a free plan given by the owner, and a paid plan that has ended (leaving a trial marker)", async () => {
    const gift = await sub("gifted@example.org", { billing_status: "active", plan_gift: true, plan: "premium" });
    await fill(gift);
    await expect(member.deleteAccountAction(idle, fd({ t: gift.manage_token, confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(await exists(gift.id)).toBe(false);
    expect(await leftovers(gift.id)).toBe(0);

    const ended = await sub("ended.plan+news@gmail.com", { billing_status: "canceled", paddle_subscription_id: "sub_del_ended000001", canceled_at: new Date(Date.now() - 86_400_000) });
    await fill(ended);
    mocks.redirectedTo = null;
    await expect(member.deleteAccountAction(idle, fd({ t: ended.manage_token, confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirectedTo).toBe("/account/deleted");
    expect(await exists(ended.id)).toBe(false);
    expect(await leftovers(ended.id)).toBe(0);
    // Deleting the account doesn't give the address a second free trial (canonical form: dots and "+news" ignored).
    expect(await markers.hasTrialMarker("endedplan@gmail.com")).toBe(true);
  });

  it("admin: deletes with the tick box, refuses a running paid plan, needs an admin session", async () => {
    const free = await sub("admin-free@example.org");
    await fill(free);
    // Without the tick box: nothing.
    await expect(admin.adminDeleteAccountAction(fd({ id: String(free.id) }))).rejects.toThrow("NEXT_REDIRECT");
    expect(decodeURIComponent(mocks.redirectedTo ?? "")).toContain("Tick the box");
    expect(await exists(free.id)).toBe(true);
    // Not signed in as admin: nothing.
    mocks.admin = false;
    await expect(admin.adminDeleteAccountAction(fd({ id: String(free.id), confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirectedTo).toBe("/admin/login");
    expect(await exists(free.id)).toBe(true);
    mocks.admin = true;
    // A running paid plan: refused, with the way forward.
    const paying = await sub("admin-paying@example.org", { billing_status: "trialing", paddle_subscription_id: "sub_del_admin000001", trial_ends_at: new Date(Date.now() + 86_400_000) });
    await expect(admin.adminDeleteAccountAction(fd({ id: String(paying.id), confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(decodeURIComponent(mocks.redirectedTo ?? "")).toContain("paid plan is still running");
    expect(await exists(paying.id)).toBe(true);
    // Deleted, with everything kept for it.
    await expect(admin.adminDeleteAccountAction(fd({ id: String(free.id), confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(decodeURIComponent(mocks.redirectedTo ?? "")).toContain("Account deleted");
    expect(await exists(free.id)).toBe(false);
    expect(await leftovers(free.id)).toBe(0);
    // A second click: already gone.
    await expect(admin.adminDeleteAccountAction(fd({ id: String(free.id), confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(decodeURIComponent(mocks.redirectedTo ?? "")).toContain("already deleted");
    // A free plan given by the owner can be deleted.
    const gift = await sub("admin-gift@example.org", { billing_status: "active", plan_gift: true, plan: "premium" });
    await expect(admin.adminDeleteAccountAction(fd({ id: String(gift.id), confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(await exists(gift.id)).toBe(false);
    expect(await opsMessages()).toEqual([]);
  });
});
