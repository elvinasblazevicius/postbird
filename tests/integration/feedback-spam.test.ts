/**
 * The contact form end to end: a real message is stored and emailed; a suspected one is stored apart, not emailed and
 * not counted as new, and the sender is told the same. Needs TEST_DATABASE_URL (a throwaway database).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": `10.1.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }) }));

describe.skipIf(!TEST_DB)("messages from the contact forms (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  const sent: string[] = [];
  const send = async (over: Record<string, string> = {}) => {
    const { feedbackAction } = await import("@/app/feedback/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ kind: "other", message: "The remote filter shows a job in Geneva.", open_ms: "30000", ...over })) f.set(k, v);
    return feedbackAction({ status: "idle", message: "" }, f);
  };
  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.RESEND_API_KEY = "re_test_stub";
    vi.stubGlobal("fetch", async (_u: string, init?: RequestInit) => { sent.push(String(init?.body)); return Response.json({ id: "stub" }); });
    sql = (await import("@/lib/db")).getSql();
    await sql`alter table feedback add column if not exists spam boolean not null default false`;
  });
  beforeEach(async () => { sent.length = 0; await sql`delete from feedback`; });
  afterAll(async () => { vi.unstubAllGlobals(); await sql`delete from feedback`; await sql.end(); });

  it("stores and emails a real message", async () => {
    expect(await send()).toMatchObject({ status: "success" });
    expect(sent).toHaveLength(1);
    expect(await sql`select spam from feedback`).toEqual([{ spam: false }]);
  });

  it("keeps a suspected one apart: stored, not emailed, not counted as new, and the sender sees no difference", async () => {
    const { feedbackUnread } = await import("@/app/admin/feedback-seen");
    await sql`delete from settings where key = 'admin_feedback_seen_id'`;
    expect(await send({ message: "Boost your website traffic with our backlinks https://spam.example" })).toMatchObject({ status: "success" });
    expect(sent).toHaveLength(0);
    expect(await sql`select spam from feedback`).toEqual([{ spam: true }]);
    expect(await feedbackUnread()).toBe(0);
  });

  it("two people may write the same words; a filled honeypot is dropped", async () => {
    await send({ message: "Please cancel my subscription", email: "a@example.org" });
    await send({ message: "Please cancel my subscription", email: "b@example.org" });
    expect(sent).toHaveLength(2);
    await send({ message: "Another message altogether", website: "http://x.example" });
    expect((await sql`select count(*)::int as n from feedback where spam`)[0].n).toBe(0);
    expect((await sql`select count(*)::int as n from feedback`)[0].n).toBe(2);
  });

  it("emails at most 30 a day, except about billing, and spam never uses that up", async () => {
    await sql`insert into feedback (kind, message, spam) select 'other', 's' || g, true from generate_series(1, 40) g`;
    await send();
    expect(sent).toHaveLength(1);
    await sql`insert into feedback (kind, message) select 'other', 'm' || g from generate_series(1, 30) g`;
    await send({ message: "One more idea for you" });
    expect(sent).toHaveLength(1);
    await send({ kind: "contact", topic: "billing", email: "c@example.org", message: "I was charged twice" });
    expect(sent).toHaveLength(2);
  });
});
