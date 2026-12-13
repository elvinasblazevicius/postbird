/**
 * Premium's deadline reminders for saved vacancies (src/lib/digest.ts): at the top of the day's
 * alert, or in an email of their own; once each; never for a vacancy marked applied, nor for free
 * accounts. Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are
 * emptied). Email sending is stubbed.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("deadline reminders for saved vacancies (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  const sent: { to: string; subject: string; text: string }[] = [];
  const ids: Record<string, number> = {};
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.RESEND_API_KEY = "re_test_stub";
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      if (!String(url).startsWith("https://api.resend.com/")) throw new Error(`unexpected fetch in test: ${url}`);
      const body = JSON.parse(String(init?.body ?? "null"));
      for (const m of Array.isArray(body) ? body : [body]) sent.push({ to: m.to[0], subject: m.subject, text: m.text });
      return Response.json(Array.isArray(body) ? { data: body.map(() => ({ id: "stub" })) } : { id: "stub" });
    });
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe(`truncate subscribers, saved_searches, saved_jobs, jobs, job_sources, organizations, digests, alert_jobs_sent restart identity cascade`);
    await sql`update locks set locked_until = null, holder = null`;
    await sql`insert into organizations (slug, name, logo_checked_at) values ('rem-org', 'Reminder Agency', now())`;
    const jobs: [string, string | null, string][] = [
      ["Closes Soon Officer", day(2), "10 days"], ["Applied Officer", day(1), "10 days"], ["Later Officer", day(20), "10 days"],
      ["Brand New Water Officer", day(30), "1 hour"], ["Fresh Closing Officer", day(2), "1 hour"],
    ];
    for (const [t, deadline, age] of jobs) {
      const slug = t.toLowerCase().replace(/\W+/g, "-");
      ids[t] = (await sql`
        insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, deadline)
        values (${slug}, ${t}, (select id from organizations where slug = 'rem-org'), ${`https://example.org/${slug}`}, 'example.org', ${`h-${slug}`}, 'active',
                now() - ${age}::interval, now() - ${age}::interval, ${deadline}) returning id::int as id`)[0].id;
    }
    const sub = async (email: string, billing: string) => (await sql`
      insert into subscribers (email, status, confirmed_at, wants_alerts, frequency, billing_status, unsubscribe_token)
      values (${email}, 'confirmed', now(), true, 'daily', ${billing}, ${email.padEnd(24, "x")}) returning id::int as id`)[0].id;
    const premium = await sub("premium@example.org", "active");
    const free = await sub("free@example.org", "none");
    const alerted = await sub("alerted@example.org", "active");
    const onlyReminder = await sub("onlyreminder@example.org", "active");
    const save = async (s: number, t: string, stage: string | null = null) =>
      sql`insert into saved_jobs (subscriber_id, job_id, path, title, stage) values (${s}, ${ids[t]}, ${`/jobs/x-${ids[t]}`}, ${t}, ${stage})`;
    await save(premium, "Closes Soon Officer");
    await save(premium, "Applied Officer", "applied");
    await save(premium, "Later Officer");
    await save(free, "Closes Soon Officer");
    await save(alerted, "Closes Soon Officer");
    // Due for an alert today, with a new match: the reminder rides on it.
    await sql`insert into saved_searches (subscriber_id, search, label) values (${alerted}, 'q=water', 'Water')`;
    // Today's only new match is a vacancy already saved and in the reminder: no "0 new vacancies" alert.
    await save(onlyReminder, "Fresh Closing Officer");
    await sql`insert into saved_searches (subscriber_id, search, label) values (${onlyReminder}, 'q=fresh', 'Fresh')`;
  });
  afterAll(async () => { vi.unstubAllGlobals(); await sql?.end(); });

  it("puts the day's reminder at the top of the alert, and sends the others in an email of their own, once", async () => {
    const digest = await import("@/lib/digest");
    expect(await digest.runAlerts()).toMatchObject({ sent: 1 });
    const alert = sent.find((m) => m.to === "alerted@example.org")!;
    expect(alert.text.indexOf("A vacancy you saved closes soon")).toBeGreaterThan(-1);
    expect(alert.text.indexOf("Closes Soon Officer")).toBeLessThan(alert.text.indexOf("Brand New Water Officer"));

    expect(sent.find((m) => m.to === "onlyreminder@example.org")).toBeUndefined();
    // …and the reminded vacancy counts as listed, so tomorrow's alert doesn't offer it as new.
    const listed = await sql`select 1 from alert_jobs_sent a join subscribers s on s.id = a.subscriber_id where s.email = 'onlyreminder@example.org' and a.job_id = ${ids["Fresh Closing Officer"]}`;
    expect(listed).toHaveLength(1);
    expect(await digest.runSavedReminders()).toMatchObject({ sent: 2, failed: 0 });
    expect(sent.find((m) => m.to === "onlyreminder@example.org")?.subject).toBe("Fresh Closing Officer closes in 2 days");
    const own = sent.find((m) => m.to === "premium@example.org")!;
    expect(own.subject).toBe("Closes Soon Officer closes in 2 days");
    expect(own.text).not.toMatch(/Applied Officer|Later Officer/);
    // Free accounts: no reminder. The alerted subscriber: not twice.
    expect(sent.filter((m) => m.to === "free@example.org" || m.to === "alerted@example.org")).toHaveLength(1);
    // Once each.
    expect(await digest.runSavedReminders()).toMatchObject({ sent: 0 });
  });
});
