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
    down.ai.screen = async () => { down.ai.usage.failed++; down.ai.usage.outage = (down.ai.usage.outage ?? 0) + 1; return new Map(); };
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

  it("says in one line when nothing new fits the CV, only if the CV was just matched", async () => {
    const { runAlerts } = await import("@/lib/digest");
    const addWaterJob = async (slug: string, title: string, seen: Date) => sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, page_text)
      values (${slug}, ${title}, (select id from organizations where slug = 'cv-agency'), ${`https://example.org/${slug}`}, 'example.org', ${`hash-${slug}`}, 'active', ${seen}, ${seen},
              ${`${title}. ${"Requirements: a degree and years of relevant experience. ".repeat(10)}`})`;
    const lastMail = () => sent.filter((m) => m.to === "cv@example.org").at(-1)!.text;
    const NO_FIT = "None of the new vacancies checked against your CV so far fits it closely.";
    // Matched an hour before the run: the new vacancies were screened, and none fits.
    const day1 = new Date(Date.now() + 86_400_000);
    await addWaterJob("water-tester", "Water Tester", new Date());
    await sql`update subscriber_cvs set matched_at = ${new Date(day1.getTime() - 3_600_000)} where subscriber_id = ${subId}`;
    expect(await runAlerts({ now: day1 })).toMatchObject({ sent: 1, failed: 0 });
    expect(lastMail()).toContain("Water Tester");
    expect(lastMail()).toContain(NO_FIT);
    // Matched two days before (the AI budget used up since, say): nothing is claimed.
    const day2 = new Date(Date.now() + 2 * 86_400_000);
    // Seen after the day-1 email (the run's clock is moved on, the vacancy's first-seen time with it).
    await addWaterJob("water-pump", "Water Pump Mechanic", new Date(day1.getTime() + 3_600_000));
    await sql`update subscriber_cvs set matched_at = now() where subscriber_id = ${subId}`;
    expect(await runAlerts({ now: day2 })).toMatchObject({ sent: 1, failed: 0 });
    expect(lastMail()).toContain("Water Pump Mechanic");
    expect(lastMail()).not.toContain("fits it closely");
    await sql`delete from jobs where slug in ('water-tester', 'water-pump')`;
  });

  it("a vacancy with a lot of HTML but too little text to judge never keeps the CV 'being matched'", async () => {
    const { runMatching } = await import("@/lib/matching/run");
    // Over 300 characters of HTML, under 300 of text: not screened, so it must not count as still to screen either.
    // (And a "<" in a page's plain text hides nothing after it.)
    await sql`update jobs set page_text = 'Contract < 12 months. ' || page_text where slug = 'driver'`;
    const html = `<div class="${"x".repeat(200)}"><p>${"&nbsp;".repeat(40)}Apply on our site.</p></div>`;
    await sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, description_html)
      values ('thin-html', 'Thin Page', (select id from organizations where slug = 'cv-agency'), 'https://example.org/thin', 'example.org', 'hash-thin', 'active', now() - interval '1 hour', now() - interval '1 hour', ${html})`;
    await sql`update subscriber_cvs set matched_at = null where subscriber_id = ${subId}`;
    const { ai, seen } = fakeAi();
    await runMatching({ ai });
    expect(seen.screened).toHaveLength(0);
    expect((await sql`select matched_at from subscriber_cvs where subscriber_id = ${subId}`)[0].matched_at).toBeTruthy();
    await sql`delete from jobs where slug = 'thin-html'`;
  });

  it("emails a good fit found in a vacancy listed before the last alert (a new CV, or matching that finished late), once", async () => {
    const { runAlerts } = await import("@/lib/digest");
    const day = new Date(Date.now() + 3 * 86_400_000);
    // Listed ten days ago, well before the last alert; matched only now, and a good match rather than a strong one.
    await sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, listed_at, published_at, page_text)
      values ('older-fit', 'Compliance Officer', (select id from organizations where slug = 'cv-agency'), 'https://example.org/older', 'example.org', 'hash-older', 'active',
              now() - interval '10 days', now() - interval '10 days', now() - interval '10 days', ${"Compliance. ".repeat(40)})`;
    const [{ id }] = await sql`select id::int as id from jobs where slug = 'older-fit'`;
    await sql`insert into cv_matches (subscriber_id, job_id, score, reasons) values (${subId}, ${id}, 70, '[]')`;
    await sql`update subscriber_cvs set matched_at = now() where subscriber_id = ${subId}`;
    const before = sent.length;
    expect(await runAlerts({ now: day })).toMatchObject({ sent: 1, failed: 0 });
    expect(sent.at(-1)!.text).toContain("Best fits for your CV (1 new match)");
    expect(sent.at(-1)!.text).toContain("Compliance Officer");
    // Never a second time.
    await runAlerts({ now: new Date(day.getTime() + 86_400_000) });
    expect(sent).toHaveLength(before + 1);
    await sql`delete from jobs where slug = 'older-fit'`;
  });

  it("never emails a fit the member has applied to, or was already reminded of", async () => {
    const { cvMatchedJobs } = await import("@/lib/jobs");
    const [{ id }] = await sql`select id::int as id from jobs where slug = 'fraud-investigator'`;
    await sql`delete from alert_jobs_sent where subscriber_id = ${subId}`;
    const list = async () => (await cvMatchedJobs(subId, { limit: 10, minScore: 65, toEmail: true })).map((j: { id: number }) => Number(j.id));
    expect(await list()).toContain(id);
    await sql`insert into saved_jobs (subscriber_id, job_id, path, title, stage) values (${subId}, ${id}, '/jobs/x', 'X', 'applied')`;
    expect(await list()).not.toContain(id);
    await sql`update saved_jobs set stage = 'saved' where subscriber_id = ${subId}`;
    expect(await list()).toContain(id);
    // A closing reminder lists it: written down with the rest, so no later alert calls it new.
    const { runAlerts } = await import("@/lib/digest");
    await sql`update jobs set deadline = current_date + 2 where id = ${id}`;
    await sql`insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, page_text)
      values ('water-new', 'Water Planner', (select id from organizations where slug = 'cv-agency'), 'https://example.org/wn', 'example.org', 'hash-wn', 'active', now() + interval '5 days', now(), 'Water')`;
    await sql`update subscriber_cvs set matched_at = now() where subscriber_id = ${subId}`;
    await runAlerts({ now: new Date(Date.now() + 6 * 86_400_000) });
    expect(sent.at(-1)!.text).toContain("Water Planner");
    expect(await list()).not.toContain(id);
    await sql`delete from jobs where slug = 'water-new'`;
    await sql`delete from saved_jobs where subscriber_id = ${subId}`;
    await sql`update jobs set deadline = null where id = ${id}`;
  });

  it("one CV's failure doesn't stop the others", async () => {
    const { runMatching } = await import("@/lib/matching/run");
    const [other] = await sql`
      insert into subscribers (email, status, confirmed_at, wants_alerts, frequency, billing_status, unsubscribe_token)
      values ('cv2@example.org', 'confirmed', now(), true, 'daily', 'active', ${"unsub-cv2".padEnd(24, "x")}) returning id::int as id`;
    await sql`insert into subscriber_cvs (subscriber_id, file_name, cv_text, facts, ai_consent_at) values (${other.id}, 'b.pdf', ${"Second CV. ".repeat(60)}, '{}', now())`;
    const { ai } = fakeAi();
    const screen = ai.screen.bind(ai);
    ai.screen = async (cv, jobs) => { if (cv.includes("Second CV")) throw new Error("query timed out"); return screen(cv, jobs); };
    expect(await runMatching({ ai })).toMatchObject({ cvsMatched: 1 });
    await sql`delete from subscribers where id = ${other.id}`;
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

  describe("the free CV check (one per subscriber without a plan)", () => {
    const CV = `Sam Roe\nFraud investigator with an MSc in Criminology, sam@example.org. 8 years of experience in fraud investigation.\n${"Detail. ".repeat(40)}`;
    /** The stand-in AI, here with a price per call, so the free checks' share of the budget can be seen. */
    function pricedAi() {
      const f = fakeAi();
      const screen = f.ai.screen;
      f.ai.screen = async (cv, jobs) => { f.ai.usage.calls++; f.ai.usage.usd += 0.02; return screen(cv, jobs); };
      return f;
    }
    async function freeSub(email: string, search = "q=fraud"): Promise<number> {
      const [s] = await sql`
        insert into subscribers (email, status, confirmed_at, weekly_email, billing_status, unsubscribe_token)
        values (${email}, 'confirmed', now(), true, 'none', ${`unsub-${email}`.padEnd(24, "x")}) returning id::int as id`;
      await sql`insert into saved_searches (subscriber_id, search, label) values (${s.id}, ${search}, 'Fraud')`;
      return s.id;
    }

    it("compares the CV with the vacancies for the saved search only, reviews the best few, emails when ready, and runs once", async () => {
      const free = await import("@/lib/matching/free-check");
      const { saveCv } = await import("@/lib/matching/cv");
      const { runMatching, liveCvCount } = await import("@/lib/matching/run");
      const { sendFreeCheckEmail } = await import("@/lib/matching/free-check-email");
      const { cvMatchedJobs } = await import("@/lib/jobs");
      // Small numbers, so the limits show with ten test vacancies.
      Object.assign(free.FREE_CHECK, { enabled: true, screenMax: 4, fillTo: 3, reviews: 2 });
      await sql`delete from ai_spend`;
      const id = await freeSub("free-check@example.org");
      expect(await free.claimFreeCheck(id)).toBe("claimed");
      await saveCv(id, CV, "cv.pdf", true);
      expect(await liveCvCount()).toBe(1);
      // The one vacancy the search finds, filled up to three with the newest.
      const ids = await free.freeCheckJobIds(id);
      expect(ids).toHaveLength(3);
      const [fraud] = await sql`select id::int as id from jobs where slug = 'fraud-investigator'`;
      expect(ids[0]).toBe(fraud.id);

      const done: number[] = [];
      sent.length = 0;
      const { ai, seen } = pricedAi();
      const res = await runMatching({ ai, onFreeCheckDone: async (sub) => { done.push(sub); await sendFreeCheckEmail(sub); } });
      expect(res).toMatchObject({ freeChecks: 1 });
      expect(seen.screened.sort()).toEqual([...ids].sort());
      expect(seen.reviewed).toHaveLength(2); // the best two, however well they fit
      expect(seen.reviewed).toContain(fraud.id);
      expect(seen.cvs.every((c) => !c.includes("Sam") && !c.includes("sam@"))).toBe(true);
      expect(done).toEqual([id]);
      expect(await free.freeCheckState(id)).toMatchObject({ count: 3 });
      expect((await free.freeCheckState(id)).doneAt).toBeTruthy();
      expect(await cvMatchedJobs(id, { limit: 5, minScore: 0 })).toHaveLength(2);
      const mail = sent.find((m) => m.to === "free-check@example.org")!;
      expect(mail.text).toContain("Your free CV check is ready");
      // The stand-in AI reviews at 86: a close fit. The search found one vacancy, so the rest are the newest.
      expect(mail.text).toContain("We compared your CV with 3 open vacancies, those for your search first. These 2 fit best, with the requirements you meet and what's missing.");
      expect(mail.text).toContain("Fraud Investigator");
      expect(mail.text).toContain("http://localhost:3000/account/matches");
      expect(mail.text).not.toMatch(/account\?t=|signin\?k=/);
      // Its cost counts in the month's total and, on its own row, in the free checks' share.
      const spend = await sql<{ provider: string; usd: string }[]>`select provider, usd::text as usd from ai_spend order by provider`;
      expect(spend.map((r: { provider: string; usd: string }) => [r.provider, Number(r.usd)])).toEqual([["claude", 0.02], ["claude_free", 0.02]]);

      // Once: the next run does nothing more for it, keeps its result, and a second claim is refused.
      const again = pricedAi();
      expect(await runMatching({ ai: again.ai })).toMatchObject({ freeChecks: 0 });
      expect(again.seen.screened).toHaveLength(0);
      expect(await cvMatchedJobs(id, { limit: 5, minScore: 0 })).toHaveLength(2);
      expect(await free.claimFreeCheck(id)).toBe("used");
    });

    it("free checks stop at their share of the month's budget and at the day's limit, and never take a member's place", async () => {
      const free = await import("@/lib/matching/free-check");
      const { saveCv } = await import("@/lib/matching/cv");
      const { runMatching } = await import("@/lib/matching/run");
      // On its own state, whatever ran before.
      await sql`delete from ai_spend`;
      Object.assign(free.FREE_CHECK, { perDay: 20 });
      const waiting = await freeSub("free-waiting@example.org");
      expect(await free.claimFreeCheck(waiting)).toBe("claimed");
      await saveCv(waiting, CV, "cv.pdf", true);
      // The free checks' share (a quarter of $20) is used up: this one waits, and no new one is taken.
      await sql`insert into ai_spend (month, provider, usd, calls) values (date_trunc('month', now())::date, 'claude_free', 5, 1)`;
      const { ai, seen } = pricedAi();
      expect(await runMatching({ ai })).toMatchObject({ freeChecks: 0 });
      expect(seen.screened).toHaveLength(0);
      const late = await freeSub("free-late@example.org");
      expect(await free.claimFreeCheck(late)).toBe("full-month");
      expect((await free.freeCheckState(late)).usedAt).toBeNull();
      // With room in the budget again, the day's limit still holds (one claim today is already one too many at 1).
      await sql`update ai_spend set usd = 0.02 where provider = 'claude_free'`;
      Object.assign(free.FREE_CHECK, { perDay: 1 });
      expect(await free.claimFreeCheck(late)).toBe("full-day");
      Object.assign(free.FREE_CHECK, { perDay: 20 });
      expect(await free.claimFreeCheck(late)).toBe("claimed");
      // Someone with a plan is matched as a member, never as a free check.
      const [paid] = await sql`
        insert into subscribers (email, status, confirmed_at, billing_status, unsubscribe_token)
        values ('free-paid@example.org', 'confirmed', now(), 'active', ${"unsub-free-paid".padEnd(24, "x")}) returning id::int as id`;
      expect(await free.claimFreeCheck(paid.id)).toMatch(/^full-/);
      // The one waiting runs now.
      const next = pricedAi();
      expect(await runMatching({ ai: next.ai })).toMatchObject({ freeChecks: 1 });
      expect((await free.freeCheckState(waiting)).doneAt).toBeTruthy();
    });

    it("isn't done while its best few couldn't be reviewed; gives the check back after days with nothing rated; a plan started meanwhile gets a member's first day", async () => {
      const free = await import("@/lib/matching/free-check");
      const { saveCv, getCv } = await import("@/lib/matching/cv");
      const { runMatching } = await import("@/lib/matching/run");
      await sql`delete from ai_spend`;
      Object.assign(free.FREE_CHECK, { perDay: 20, screenMax: 4, fillTo: 3, reviews: 2 });
      // Reviews whose answers can't be used: screened, but not done (and tried again later), not "none is a close fit".
      const a = await freeSub("free-unreadable@example.org");
      expect(await free.claimFreeCheck(a)).toBe("claimed");
      await saveCv(a, CV, "cv.pdf", true);
      const bad = pricedAi();
      bad.ai.review = async () => null;
      await runMatching({ ai: bad.ai });
      expect((await free.freeCheckState(a)).doneAt).toBeNull();
      expect(bad.seen.screened.length).toBeGreaterThan(0);
      // Every screening answer unusable for days: given back, not used up.
      const b = await freeSub("free-nothing@example.org");
      expect(await free.claimFreeCheck(b)).toBe("claimed");
      await saveCv(b, CV, "cv.pdf", true);
      const blank = pricedAi();
      blank.ai.screen = async () => new Map();
      await runMatching({ ai: blank.ai });
      expect((await free.freeCheckState(b)).doneAt).toBeNull();
      await sql`update subscribers set free_cv_check_at = now() - interval '4 days' where id = ${b}`;
      await runMatching({ ai: blank.ai });
      expect(await free.freeCheckState(b)).toMatchObject({ usedAt: null, doneAt: null });
      // A plan starts while the first one is still waiting: the check closes, the CV is matched as a member's from the start.
      await sql`update subscribers set billing_status = 'active' where id = ${a}`;
      const member = pricedAi();
      await runMatching({ ai: member.ai });
      expect((await free.freeCheckState(a)).doneAt).toBeTruthy();
      // A member's first day: many reviews (up to the screened ones above the bar), not the few-a-day of later days.
      expect(member.seen.reviewed.length).toBeGreaterThan(0);
      expect((await getCv(a))?.matched_at).toBeTruthy();
    });
  });
});
