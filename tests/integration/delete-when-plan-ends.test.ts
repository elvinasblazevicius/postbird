/**
 * "Delete my account when my plan ends" (account page) and "Delete when the plan ends" (Admin → Subscribers), through
 * src/lib/delete-account.ts: a running paid plan is set to end at the end of its period in Stripe (no further charge)
 * and the account is marked; the daily job deletes it once the plan has ended, never before. An immediate delete is
 * still refused while the plan runs. "Keep my account" and a plan resumed in Stripe afterwards take the mark back; an
 * older Stripe event delivered late does not. Stripe is stubbed; nothing leaves the test.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ redirectedTo: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.45" }),
  cookies: async () => ({ get: () => undefined, has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { mocks.redirectedTo = url; throw new Error("NEXT_REDIRECT"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("@/app/admin/guard", () => ({ requireAdmin: async () => {} }));

const TEST_DB = process.env.TEST_DATABASE_URL;
const PERIOD_END = Math.floor(Date.UTC(2027, 0, 20, 12) / 1000);

describe.skipIf(!TEST_DB)("deleting an account when its plan ends (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let member: typeof import("@/app/delete-account-actions");
  let admin: typeof import("@/app/admin/actions");
  let lib: typeof import("@/lib/delete-account");
  let billing: typeof import("@/lib/billing/subscriptions");
  const stripeCalls: string[] = [];
  let stripeDown = false;
  const idle = { status: "idle" as const, message: "" };
  const fd = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  let seq = 0;
  type Sub = { id: number; manage_token: string; email: string };
  const sub = async (email: string, extra: Record<string, unknown> = {}): Promise<Sub> => {
    const [row] = await sql`
      insert into subscribers (email, status, confirmed_at, wants_alerts, frequency, billing_status, unsubscribe_token)
      values (${email}, 'confirmed', now(), true, 'daily', 'none', ${`unsub-dwp-${++seq}`.padEnd(24, "x")})
      returning id::int as id, manage_token, email`;
    if (Object.keys(extra).length) await sql`update subscribers set ${sql(extra)} where id = ${row.id}`;
    return row;
  };
  /** A paying member whose plan renews on PERIOD_END. */
  const paying = (email: string, subId: string, extra: Record<string, unknown> = {}) =>
    sub(email, {
      billing_status: "active", plan: "premium", paddle_subscription_id: subId, paddle_customer_id: "cus_test000001",
      paddle_customer_verified_at: new Date(), current_period_end: new Date(PERIOD_END * 1000), billing_event_at: new Date(Date.now() - 86_400_000), ...extra,
    });
  const row = async (id: number) => (await sql`select delete_requested_at, delete_requested_by, cancel_at, billing_status from subscribers where id = ${id}`)[0];
  const exists = async (id: number) => (await sql`select 1 from subscribers where id = ${id}`).length === 1;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.STRIPE_SECRET_KEY = "sk_test_delete_later";
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    process.env.ANALYTICS_SALT = "test-analytics-salt-0123456789";
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      if (!u.startsWith("https://api.stripe.com/v1/")) throw new Error(`unexpected fetch in test: ${u}`);
      stripeCalls.push(`${method} ${u.replace("https://api.stripe.com/v1", "")} ${String(init?.body ?? "")}`);
      if (stripeDown) return Response.json({ error: { code: "internal_error" } }, { status: 500 });
      const id = u.match(/\/subscriptions\/(sub_\w+)$/)?.[1];
      if (method === "POST" && id && String(init?.body).includes("cancel_at_period_end=true")) {
        return Response.json({
          id, object: "subscription", status: "active", customer: "cus_test000001", metadata: {}, cancel_at_period_end: true, cancel_at: null,
          items: { data: [{ price: { id: "price_test", recurring: { interval: "month", interval_count: 1 } }, current_period_start: PERIOD_END - 30 * 86_400, current_period_end: PERIOD_END }] },
        });
      }
      return Response.json({ error: { code: "not_found" } }, { status: 404 });
    });
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate subscribers, saved_searches, feedback, ops_events, trial_markers, rate_limits, paddle_events, billing_flags restart identity cascade");
    member = await import("@/app/delete-account-actions");
    admin = await import("@/app/admin/actions");
    lib = await import("@/lib/delete-account");
    billing = await import("@/lib/billing/subscriptions");
  });

  beforeEach(async () => {
    mocks.redirectedTo = null;
    stripeCalls.length = 0;
    stripeDown = false;
    await sql`delete from rate_limits`;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    delete process.env.STRIPE_SECRET_KEY;
    await sql?.end();
  });

  it("member: cancels the plan at its end in Stripe, marks the account with the date, and still refuses an immediate delete", async () => {
    const me = await paying("later@example.org", "sub_later000001");
    const r = await member.deleteWhenPlanEndsAction(idle, fd({ t: me.manage_token, confirm: "on" }));
    expect(r).toMatchObject({ status: "success", message: expect.stringContaining("20 Jan 2027") });
    expect(stripeCalls).toEqual([expect.stringMatching(/^POST \/subscriptions\/sub_later000001 cancel_at_period_end=true/)]);
    const after = await row(me.id);
    expect(after.delete_requested_at).not.toBeNull();
    expect(after.delete_requested_by).toBe("member");
    expect(new Date(after.cancel_at).getTime()).toBe(PERIOD_END * 1000);
    // Still running: "Delete my account" now is refused, and the daily job keeps it.
    expect(await member.deleteAccountAction(idle, fd({ t: me.manage_token, confirm: "on" }))).toMatchObject({ status: "error", message: lib.CANCEL_FIRST });
    expect(await lib.deleteAccountsWhosePlanEnded()).toEqual({ deleted: 0, waiting: 0 });
    expect(await exists(me.id)).toBe(true);
  });

  it("member: needs the tick box; Stripe down changes nothing; a plan already set to end isn't canceled again", async () => {
    const me = await paying("careful-later@example.org", "sub_later000002");
    expect(await member.deleteWhenPlanEndsAction(idle, fd({ t: me.manage_token }))).toMatchObject({ status: "error", message: expect.stringContaining("Tick the box") });
    stripeDown = true;
    expect(await member.deleteWhenPlanEndsAction(idle, fd({ t: me.manage_token, confirm: "on" }))).toMatchObject({ status: "error", message: expect.stringContaining("nothing was changed") });
    expect((await row(me.id)).delete_requested_at).toBeNull();
    stripeDown = false;
    stripeCalls.length = 0;
    const ending = await paying("ending@example.org", "sub_later000003", { cancel_at: new Date(PERIOD_END * 1000) });
    expect(await member.deleteWhenPlanEndsAction(idle, fd({ t: ending.manage_token, confirm: "on" }))).toMatchObject({ status: "success" });
    expect(stripeCalls).toEqual([]);
    expect((await row(ending.id)).delete_requested_at).not.toBeNull();
  });

  it("member: without a running paid plan there is nothing to wait for", async () => {
    const free = await sub("free-later@example.org");
    expect(await member.deleteWhenPlanEndsAction(idle, fd({ t: free.manage_token, confirm: "on" }))).toMatchObject({ status: "success", message: expect.stringContaining("delete your account now") });
    expect((await row(free.id)).delete_requested_at).toBeNull();
    expect(stripeCalls).toEqual([]);
  });

  it("the daily job deletes a marked account once its plan has ended, and only a marked one", async () => {
    const marked = await paying("marked@example.org", "sub_later000004");
    const unmarked = await paying("unmarked@example.org", "sub_later000005");
    await lib.deleteWhenPlanEnds(marked.id, "member");
    await sql`update subscribers set billing_status = 'canceled', plan = 'free', canceled_at = now() where id = any(${[marked.id, unmarked.id]})`;
    expect(await lib.deleteAccountsWhosePlanEnded()).toEqual({ deleted: 1, waiting: 0 });
    expect(await exists(marked.id)).toBe(false);
    expect(await exists(unmarked.id)).toBe(true);
  });

  it("a free plan given after the plan ended keeps the account (the job skips any running plan)", async () => {
    const me = await paying("gifted-later@example.org", "sub_later000099");
    await lib.deleteWhenPlanEnds(me.id, "member");
    // The plan ends; before the daily run the owner gives a free plan (what giftPlanAction writes, mark kept to test the job's own guard).
    await sql`update subscribers set billing_status = 'active', plan_gift = true, paddle_subscription_id = null where id = ${me.id}`;
    expect(await lib.deleteAccountsWhosePlanEnded()).toEqual({ deleted: 0, waiting: 0 });
    expect(await exists(me.id)).toBe(true);
  });

  it("Keep my account takes the mark back; the plan stays set to end", async () => {
    const me = await paying("keeper@example.org", "sub_later000006");
    await lib.deleteWhenPlanEnds(me.id, "member");
    expect(await member.keepAccountAction(idle, fd({ t: me.manage_token }))).toMatchObject({ status: "success" });
    const after = await row(me.id);
    expect(after.delete_requested_at).toBeNull();
    expect(after.cancel_at).not.toBeNull();
    await sql`update subscribers set billing_status = 'canceled' where id = ${me.id}`;
    await lib.deleteAccountsWhosePlanEnded();
    expect(await exists(me.id)).toBe(true);
  });

  it("a plan resumed in Stripe afterwards takes the mark back; an older event delivered late doesn't", async () => {
    const me = await paying("resumer@example.org", "sub_later000007");
    await lib.deleteWhenPlanEnds(me.id, "member");
    const snapshot = (cancel: boolean) => ({
      id: "sub_later000007", status: "active", customer_id: "cus_test000001", custom_data: null,
      billing_cycle: { interval: "month", frequency: 1 },
      current_billing_period: { starts_at: new Date((PERIOD_END - 30 * 86_400) * 1000).toISOString(), ends_at: new Date(PERIOD_END * 1000).toISOString() },
      next_billed_at: cancel ? null : new Date(PERIOD_END * 1000).toISOString(),
      scheduled_change: cancel ? { action: "cancel", effective_at: new Date(PERIOD_END * 1000).toISOString() } : null,
      items: [{ price: { id: "price_test" }, trial_dates: null }],
    });
    // An event from before the request (renewing, as it was then) arrives late: the request stands.
    await billing.handleBillingEvent({ event_id: "evt_late_0001", event_type: "subscription.updated", occurred_at: new Date(Date.now() - 60_000).toISOString(), data: snapshot(false) });
    expect(await row(me.id)).toMatchObject({ cancel_at: null, delete_requested_at: expect.any(Date) });
    // Stripe's own event for the cancel keeps it too.
    await billing.handleBillingEvent({ event_id: "evt_cancel_0001", event_type: "subscription.updated", occurred_at: new Date(Date.now() + 1_000).toISOString(), data: snapshot(true) });
    expect((await row(me.id)).delete_requested_at).not.toBeNull();
    // Resumed later: the plan runs on, so the account isn't deleted.
    await billing.handleBillingEvent({ event_id: "evt_resume_0001", event_type: "subscription.updated", occurred_at: new Date(Date.now() + 60_000).toISOString(), data: snapshot(false) });
    expect((await row(me.id)).delete_requested_at).toBeNull();
  });

  it("admin: the same option, and Keep the account", async () => {
    const them = await paying("asked-by-email@example.org", "sub_later000008");
    await expect(admin.adminDeleteWhenPlanEndsAction(fd({ id: String(them.id) }))).rejects.toThrow("NEXT_REDIRECT");
    expect(decodeURIComponent(mocks.redirectedTo ?? "")).toContain("Tick the box");
    expect((await row(them.id)).delete_requested_at).toBeNull();
    await expect(admin.adminDeleteWhenPlanEndsAction(fd({ id: String(them.id), confirm: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(decodeURIComponent(mocks.redirectedTo ?? "")).toContain("deleted when it ends");
    expect(await row(them.id)).toMatchObject({ delete_requested_by: "admin" });
    await expect(admin.adminKeepAccountAction(fd({ id: String(them.id) }))).rejects.toThrow("NEXT_REDIRECT");
    expect((await row(them.id)).delete_requested_at).toBeNull();
  });
});
