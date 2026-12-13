/**
 * CV matching end to end, with a stand-in for the AI: vacancies are screened and the best reviewed,
 * stored, listed best first, and the best new ones open the daily alert. Runs only with
 * TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied). Email sending is stubbed.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Ai, AiJob } from "@/lib/matching/ai";

const TEST_DB = process.env.TEST_DATABASE_URL;

/** A stand-in AI: fraud vacancies fit, the rest don't; it records what it was shown. */
function fakeAi() {
  const seen = { cvs: [] as string[], screened: [] as number[], reviewed: [] as number[] };
  const ai: Ai = {
    usage: { calls: 0, failed: 0, usd: 0 },
    async screen(cv: string, jobs: AiJob[]) {
      seen.cvs.push(cv);
      seen.screened.push(...jobs.map((j) => j.id));
      return new Map(jobs.map((j) => [j.id, j.title.includes("Fraud") ? 92 : 30] as [number, number]));
    },
    async review(_cv: string, job: AiJob) {
      seen.reviewed.push(job.id);
      return { score: 86, reasons: [
        { ok: true, level: "met" as const, text: "Asks for 5 years in fraud investigation: you have about 8" },
        { ok: false, level: "partial" as const, text: "Asks for fluent Arabic: your CV doesn't mention Arabic" },
      ] };
    },
  };
  return { ai, seen };
}

describe.skipIf(!TEST_DB)("CV matching (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let subId = 0;
  const sent: { to: string; text: string }[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.RESEND_API_KEY = "re_test_stub";
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      if (!String(url).startsWith("https://api.resend.com/")) throw new Error(`unexpected fetch in test: ${url}`);
      const body = JSON.parse(String(init?.body ?? "null"));
      for (const m of Array.isArray(body) ? body : [body]) sent.push({ to: m.to[0], text: m.text });
      return Response.json(Array.isArray(body) ? { data: body.map(() => ({ id: "stub" })) } : { id: "stub" });
    });
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe(`truncate subscribers, saved_searches, jobs, job_sources, organizations, digests restart identity cascade`);
    await sql`update locks set locked_until = null, holder = null`;
    await sql`insert into organizations (slug, name, logo_checked_at) values ('cv-agency', 'CV Agency', now())`;
    const titles = ["Fraud Investigator", "Field Nurse", "Data Analyst", "Water Engineer", "Logistics Officer", "Driver", "Cook", "Guard", "Cleaner", "Gardener"];
    for (const t of titles) {
      const slug = t.toLowerCase().replace(/\W+/g, "-");
      await sql`
        insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, min_education, languages, page_text)
        values (${slug}, ${t}, (select id from organizations where slug = 'cv-agency'), ${`https://example.org/${slug}`}, 'example.org',
                ${`hash-${slug}`}, 'active', now() - interval '2 hours', now() - interval '2 hours',
                ${t === "Fraud Investigator" ? "Master's" : null}, ${t === "Fraud Investigator" ? ["Arabic"] : null},
                ${`${t}. ${"Requirements: a degree and years of relevant experience. ".repeat(10)}`})`;
    }
    const [s] = await sql`
      insert into subscribers (email, status, confirmed_at, wants_alerts, frequency, billing_status, unsubscribe_token)
      values ('cv@example.org', 'confirmed', now(), true, 'daily', 'active', ${"unsub-cv".padEnd(24, "x")})
      returning id::int as id`;
    subId = s.id;
    await sql`insert into saved_searches (subscriber_id, search, label) values (${subId}, 'q=water', 'Water')`;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql?.end();
  });

  it("matches nothing without consent to AI matching", async () => {
    const { saveCv } = await import("@/lib/matching/cv");
    const { runMatching, liveCvCount } = await import("@/lib/matching/run");
    await saveCv(subId, `Jane Doe\nFraud investigator with an MSc in Criminology, jane@example.org. 8 years of experience in fraud investigation.\n${"Detail. ".repeat(40)}`, "cv.pdf");
    expect(await liveCvCount()).toBe(0);
    const { ai, seen } = fakeAi();
    expect(await runMatching({ ai })).toMatchObject({ cvsMatched: 0 });
    expect(seen.screened).toHaveLength(0);
    expect(await runMatching({ ai: null })).toEqual({ skipped: "AI matching needs ANTHROPIC_API_KEY." });
  });

  it("with consent, screens every open vacancy, reviews the best and lists them best first", async () => {
    const { setAiConsent, getCv } = await import("@/lib/matching/cv");
    const { runMatching } = await import("@/lib/matching/run");
    const { cvMatchedJobs } = await import("@/lib/jobs");
    await setAiConsent(subId, true);
    const { ai, seen } = fakeAi();
    const res = await runMatching({ ai });
    expect(res).toMatchObject({ cvsMatched: 1, matches: 1, ai: { screened: 10, reviewed: 1 } });
    // The AI never sees the name or the email address.
    expect(seen.cvs.every((c) => !c.includes("Jane") && !c.includes("jane@"))).toBe(true);
    expect((await getCv(subId))?.matched_at).toBeTruthy();
    const list = await cvMatchedJobs(subId, { limit: 10, minScore: 0 });
    expect(list.map((j: { title: string }) => j.title)).toEqual(["Fraud Investigator"]);
    expect(list[0].match_score).toBe(86);
    expect(list[0].match_reasons[1]).toMatchObject({ level: "partial" });
    // Nothing is screened or reviewed twice.
    const again = fakeAi();
    expect(await runMatching({ ai: again.ai })).toMatchObject({ cvsMatched: 1, matches: 1 });
    expect(again.seen.screened).toHaveLength(0);
    expect(again.seen.reviewed).toHaveLength(0);
  });

  it("a screening call that fails isn't paid for again at every run: its vacancies wait a day", async () => {
    const { runMatching } = await import("@/lib/matching/run");
    await sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, page_text)
      values ('late-arrival', 'Late Arrival', (select id from organizations where slug = 'cv-agency'), 'https://example.org/late', 'example.org', 'hash-late', 'active', now(), now(),
              ${`Late Arrival. ${"Requirements: a degree and years of relevant experience. ".repeat(10)}`})`;
    const failing = fakeAi();
    failing.ai.screen = async (_cv, jobs) => { failing.seen.screened.push(...jobs.map((j) => j.id)); return new Map(); };
    await runMatching({ ai: failing.ai });
    expect(failing.seen.screened).toHaveLength(1);
    // The next run doesn't try it again…
    const next = fakeAi();
    await runMatching({ ai: next.ai });
    expect(next.seen.screened).toHaveLength(0);
    // …a day later it does, and the rating is kept.
    await sql`update cv_job_reviews set screened_at = now() - interval '25 hours' where screen is null`;
    const later = fakeAi();
    await runMatching({ ai: later.ai });
    expect(later.seen.screened).toHaveLength(1);
    expect((await sql`select count(*)::int as n from cv_job_reviews where screen is null`)[0].n).toBe(0);
    await sql`delete from jobs where slug = 'late-arrival'`;
  });

  it("when the AI service fails a call outright, nothing is noted as screened: the run stops and the next one tries again", async () => {
    const { runMatching } = await import("@/lib/matching/run");
    const { getCv } = await import("@/lib/matching/cv");
    await sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, page_text)
      values ('outage', 'Outage Officer', (select id from organizations where slug = 'cv-agency'), 'https://example.org/outage', 'example.org', 'hash-outage', 'active', now(), now(),
              ${`Outage Officer. ${"Requirements: a degree and years of relevant experience. ".repeat(10)}`})`;
    await sql`update subscriber_cvs set matched_at = null where subscriber_id = ${subId}`;
    const down = fakeAi();
    // The service is down or out of credit: the call throws inside the AI client, which counts it as failed.
    down.ai.screen = async () => { down.ai.usage.failed++; return new Map(); };
    await runMatching({ ai: down.ai });
    expect(await sql`select 1 from cv_job_reviews r join jobs j on j.id = r.job_id where j.slug = 'outage'`).toHaveLength(0);
    expect((await getCv(subId))?.matched_at).toBeNull(); // not "matched" with a vacancy never looked at
    const back = fakeAi();
    await runMatching({ ai: back.ai });
    expect(back.seen.screened).toHaveLength(1);
    expect((await getCv(subId))?.matched_at).toBeTruthy();
    await sql`delete from jobs where slug = 'outage'`;
  });

  it("the month's AI budget is a hard stop: no call once it is reached, and the owner is told", async () => {
    const { runMatching, BUDGET_REACHED } = await import("@/lib/matching/run");
    await sql`
      insert into ai_spend (month, provider, usd, calls) values (date_trunc('month', now())::date, 'claude', 25, 1)
      on conflict (month, provider) do update set usd = 25`;
    await sql`update ops_events set resolved_at = now() where resolved_at is null`;
    await sql`delete from cv_job_reviews where subscriber_id = ${subId} and job_id = (select id from jobs where slug = 'cook')`;
    const { ai, seen } = fakeAi();
    expect(await runMatching({ ai })).toEqual({ skipped: "This month's AI budget of $20 is used up." });
    expect(seen.screened).toHaveLength(0);
    expect((await sql`select message from ops_events where resolved_at is null and source = 'ai'`).map((r: { message: string }) => r.message)).toEqual([BUDGET_REACHED]);
    // Under the budget again (a new month, or a higher budget): matching carries on where it stopped.
    await sql`update ai_spend set usd = 1 where provider = 'claude'`;
    const resumed = fakeAi();
    await runMatching({ ai: resumed.ai });
    expect(resumed.seen.screened).toHaveLength(1);
    await sql`update ops_events set resolved_at = now() where resolved_at is null`;
  });

  it("opens the daily alert with the new vacancies that fit the CV best", async () => {
    const { runAlerts } = await import("@/lib/digest");
    const res = await runAlerts();
    expect(res).toMatchObject({ sent: 1, failed: 0 });
    const mail = sent.find((m) => m.to === "cv@example.org")!.text;
    // The search's new vacancies first, then the CV's, each listed once.
    expect(mail.indexOf("Water Engineer")).toBeGreaterThan(-1);
    expect(mail.indexOf("Best fits for your CV")).toBeGreaterThan(mail.indexOf("Water Engineer"));
    expect(mail.indexOf("Fraud Investigator")).toBeGreaterThan(mail.indexOf("Best fits for your CV"));
    expect(mail).toContain("Partly: Asks for fluent Arabic");
    expect(mail).not.toContain("Closing soon");
    // The CV link needs a signed-in browser: never a link that signs in (alert emails get forwarded).
    expect(mail).toContain("See all your CV matches: http://localhost:3000/account/matches\n");
    expect(mail).not.toMatch(/\/account(\/matches)?\?t=/);
    // Listed once, ever: the next alert can't list them again.
    expect((await sql`select count(*)::int as n from alert_jobs_sent where subscriber_id = ${subId}`)[0].n).toBe(2);
  });

  it("turning AI matching off stops matching and forgets what the AI said", async () => {
    const { setAiConsent } = await import("@/lib/matching/cv");
    await setAiConsent(subId, false);
    expect((await sql`select count(*)::int as n from cv_job_reviews where subscriber_id = ${subId}`)[0].n).toBe(0);
    expect((await sql`select count(*)::int as n from cv_matches where subscriber_id = ${subId}`)[0].n).toBe(0);
  });

  it("deletes the CV and its matches together", async () => {
    const { deleteCv, getCv } = await import("@/lib/matching/cv");
    await deleteCv(subId);
    expect(await getCv(subId)).toBeNull();
    expect((await sql`select count(*)::int as n from cv_matches where subscriber_id = ${subId}`)[0].n).toBe(0);
  });
});
