/**
 * Naming an alert on the account page (renameSearchAction): only with the account's own link and only
 * its own alerts, trimmed, at most ALERT_NAME_MAX characters, empty = back to the description; a name
 * survives an edit that merges two alerts, and heads the alert in the emails. Runs only with
 * TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied). Email sending is stubbed.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.8" }),
  cookies: async () => ({ get: () => undefined, has: () => false, set: () => undefined, delete: () => undefined }),
}));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("alert names (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let actions: typeof import("@/app/billing-actions");
  let lib: typeof import("@/lib/saved-searches");
  let me: { id: number; manage_token: string };
  let other: { id: number; manage_token: string };
  const sent: { to: string; text: string; html: string }[] = [];
  const idle = { status: "idle" as const, message: "" };
  const fd = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  const nameOf = async (id: number) => (await sql`select name from saved_searches where id = ${id}`)[0]?.name ?? null;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.RESEND_API_KEY = "re_test_stub";
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      if (!String(url).startsWith("https://api.resend.com/")) throw new Error(`unexpected fetch in test: ${url}`);
      const body = JSON.parse(String(init?.body ?? "null"));
      for (const m of Array.isArray(body) ? body : [body]) sent.push({ to: m.to[0], text: m.text, html: m.html });
      return Response.json(Array.isArray(body) ? { data: body.map(() => ({ id: "stub" })) } : { id: "stub" });
    });
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate subscribers, saved_searches, jobs, job_sources, organizations, digests restart identity cascade");
    await sql`update locks set locked_until = null, holder = null`;
    const sub = async (email: string) => (await sql`
      insert into subscribers (email, status, confirmed_at, wants_alerts, frequency, billing_status, unsubscribe_token)
      values (${email}, 'confirmed', now(), true, 'daily', 'active', ${`unsub-${email}`.replace(/[^\w-]/g, "-").padEnd(24, "x")})
      returning id::int as id, manage_token`)[0];
    me = await sub("namer@example.org");
    other = await sub("other-namer@example.org");
    actions = await import("@/app/billing-actions");
    lib = await import("@/lib/saved-searches");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql?.end();
  });

  it("names, renames and unnames the account's own alert", async () => {
    const [{ id }] = await sql`insert into saved_searches (subscriber_id, search, label) values (${me.id}, 'q=data', '“data”') returning id::int as id`;
    expect(await actions.renameSearchAction(idle, fd({ t: me.manage_token, id: String(id), name: "  My   data alert " }))).toEqual({ status: "success", message: "Name saved." });
    expect(await nameOf(id)).toBe("My data alert");
    expect((await lib.listSavedSearches(me.id))[0]).toMatchObject({ id, name: "My data alert", label: "“data”" });
    // Too long: refused, the name stays.
    expect(await actions.renameSearchAction(idle, fd({ t: me.manage_token, id: String(id), name: "x".repeat(81) }))).toEqual({ status: "error", message: "Use at most 80 characters." });
    expect(await nameOf(id)).toBe("My data alert");
    // Empty: back to the description.
    expect((await actions.renameSearchAction(idle, fd({ t: me.manage_token, id: String(id), name: "   " }))).status).toBe("success");
    expect(await nameOf(id)).toBeNull();
  });

  it("can't name another account's alert, or any alert without a valid account link", async () => {
    const [{ id }] = await sql`insert into saved_searches (subscriber_id, search, label) values (${other.id}, 'q=logistics', '“logistics”') returning id::int as id`;
    expect(await actions.renameSearchAction(idle, fd({ t: me.manage_token, id: String(id), name: "Mine now" }))).toEqual({ status: "error", message: "That alert was already removed." });
    expect((await actions.renameSearchAction(idle, fd({ t: "f".repeat(64), id: String(id), name: "Mine now" }))).status).toBe("error");
    expect((await actions.renameSearchAction(idle, fd({ t: me.manage_token, id: "abc", name: "Mine now" }))).status).toBe("error");
    expect(await nameOf(id)).toBeNull();
    // The database refuses an over-long name written any other way.
    await expect(sql`update saved_searches set name = ${"y".repeat(81)} where id = ${id}`).rejects.toThrow();
  });

  it("keeps the name when an edit merges the alert into another", async () => {
    const [{ id }] = await sql`insert into saved_searches (subscriber_id, search, label, name) values (${me.id}, 'q=wash', '“wash”', 'Water jobs') returning id::int as id`;
    await sql`insert into saved_searches (subscriber_id, search, label) values (${me.id}, 'q=sanitation', '“sanitation”')`;
    expect(await lib.replaceSavedSearch(me.id, id, "q=sanitation")).toEqual({ ok: true, merged: true });
    expect((await sql`select name from saved_searches where subscriber_id = ${me.id} and search = 'q=sanitation'`)[0].name).toBe("Water jobs");
  });

  it("heads the alert in the email with its name", async () => {
    const [{ id: org }] = await sql`insert into organizations (slug, name, logo_checked_at) values ('name-agency', 'Name Agency', now()) returning id`;
    for (const [i, title] of ["Data Analyst", "Sanitation Engineer"].entries()) {
      await sql`
        insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at)
        values (${`n-${i}`}, ${title}, ${org}, ${`https://example.org/n/${i}`}, 'example.org', ${`n-hash-${i}`}, 'active', now() - interval '2 hours', now() - interval '2 hours')`;
    }
    await sql`update saved_searches set name = ${"Data <alerts> & more"} where subscriber_id = ${me.id} and search = 'q=data'`;
    const { runAlerts } = await import("@/lib/digest");
    await runAlerts();
    const mail = sent.find((m) => m.to === "namer@example.org")!;
    expect(mail.text).toContain("Data <alerts> & more");
    expect(mail.html).toContain("Data &lt;alerts&gt; &amp; more");
    expect(mail.html).not.toContain("<alerts>");
    // The other alert, without its own name, is still called by its search ("Water jobs" came with the merge).
    expect(mail.text).toContain("Water jobs");
  });
});
