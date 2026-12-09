/**
 * CV matching end to end, with a stand-in for the model: vacancies and the CV are embedded, scored,
 * stored, listed best first, and the best new ones open the daily alert. Runs only with
 * TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied). Email sending is stubbed.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

/** A stand-in model: one dimension per topic word, plus a shared one, normalized. */
const TOPICS = ["fraud", "nurse", "data", "water", "logistics"];
async function fakeEmbed(texts: string[]): Promise<number[][]> {
  return texts.map((t) => {
    const v = new Array(384).fill(0);
    v[383] = 3;
    TOPICS.forEach((w, i) => { if (t.toLowerCase().includes(w)) v[i] = 4; });
    const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    return v.map((x) => x / n);
  });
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
    await sql.unsafe(`truncate subscribers, saved_searches, jobs, job_sources, organizations, digests, job_embeddings restart identity cascade`);
    await sql`update locks set locked_until = null, holder = null`;
    await sql`insert into organizations (slug, name, logo_checked_at) values ('cv-agency', 'CV Agency', now())`;
    const titles = ["Fraud Investigator", "Field Nurse", "Data Analyst", "Water Engineer", "Logistics Officer", "Driver", "Cook", "Guard", "Cleaner", "Gardener"];
    for (const t of titles) {
      const slug = t.toLowerCase().replace(/\W+/g, "-");
      await sql`
        insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, first_seen_at, published_at, min_education, languages)
        values (${slug}, ${t}, (select id from organizations where slug = 'cv-agency'), ${`https://example.org/${slug}`}, 'example.org',
                ${`hash-${slug}`}, 'active', now() - interval '2 hours', now() - interval '2 hours',
                ${t === "Fraud Investigator" ? "Master's" : null}, ${t === "Fraud Investigator" ? ["Arabic"] : null})`;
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

  it("ranks open vacancies against the CV, with reasons, and lists them best first", async () => {
    const { saveCv } = await import("@/lib/matching/cv");
    const { runMatching } = await import("@/lib/matching/run");
    const { cvMatchedJobs } = await import("@/lib/jobs");
    await saveCv(subId, `Fraud investigator with an MSc in Criminology. 8 years of experience in fraud investigation. Languages: English, French.\n${"Detail. ".repeat(40)}`, "cv.pdf");
    const res = await runMatching({ embed: fakeEmbed });
    expect(res).toMatchObject({ jobsEmbedded: 10, cvsEmbedded: 1, cvsMatched: 1 });
    const list = await cvMatchedJobs(subId, { limit: 10, minScore: 0 });
    expect(list[0].title).toBe("Fraud Investigator");
    expect(list[0].match_reasons).toEqual(expect.arrayContaining([
      { ok: true, text: "Your Master's meets the Master's asked for" },
      { ok: false, text: "Asks for Arabic, which your CV doesn't mention" },
    ]));
    // A second run only scores again: nothing new to embed.
    expect(await runMatching({ embed: fakeEmbed })).toMatchObject({ jobsEmbedded: 0, cvsEmbedded: 0, cvsMatched: 1 });
  });

  it("opens the daily alert with the new vacancies that fit the CV best", async () => {
    // Strong whatever the stand-in model's spread: the email lists scores of at least STRONG.
    await sql`update cv_matches set score = 90 where subscriber_id = ${subId} and job_id = (select id from jobs where title = 'Fraud Investigator')`;
    const { runAlerts } = await import("@/lib/digest");
    const res = await runAlerts();
    expect(res).toMatchObject({ sent: 1, failed: 0 });
    const mail = sent.find((m) => m.to === "cv@example.org")!.text;
    expect(mail.indexOf("Best fits for your CV")).toBeGreaterThan(-1);
    expect(mail.indexOf("Fraud Investigator")).toBeLessThan(mail.indexOf("Water Engineer"));
  });

  it("with AI matching on, screens the closest vacancies, reviews the best and keeps the AI's reasons", async () => {
    const { setAiConsent, getCv } = await import("@/lib/matching/cv");
    const { runMatching } = await import("@/lib/matching/run");
    const { cvMatchedJobs } = await import("@/lib/jobs");
    await sql`update jobs set page_text = title || '. ' || repeat('Requirements: a degree and years of relevant experience. ', 10)`;
    await setAiConsent(subId, true);
    expect((await getCv(subId))?.ai_consent_at).toBeTruthy();
    const seenCvs: string[] = [];
    const reviewed: number[] = [];
    const ai = {
      usage: { calls: 0, failed: 0, usd: 0 },
      async screen(cv: string, jobs: { id: number; title: string }[]) {
        seenCvs.push(cv);
        return new Map(jobs.map((j) => [j.id, j.title.includes("Fraud") ? 92 : 30] as [number, number]));
      },
      async review(_cv: string, job: { id: number; title: string }) {
        reviewed.push(job.id);
        return { score: 86, reasons: [
          { ok: true, level: "met" as const, text: "Asks for 5 years in fraud investigation: you have about 8" },
          { ok: false, level: "partial" as const, text: "Asks for fluent Arabic: your CV doesn't mention Arabic" },
        ] };
      },
    };
    const res = await runMatching({ embed: fakeEmbed, ai });
    expect(res).toMatchObject({ cvsMatched: 1, ai: { reviewed: 1 } });
    expect(reviewed).toHaveLength(1);
    const list = await cvMatchedJobs(subId, { limit: 10, minScore: 0 });
    expect(list.map((j: { title: string }) => j.title)).toEqual(["Fraud Investigator"]);
    expect(list[0].match_score).toBe(86);
    expect(list[0].match_reasons[1]).toMatchObject({ level: "partial" });
    // Nothing is screened or reviewed twice.
    reviewed.length = 0;
    expect(await runMatching({ embed: fakeEmbed, ai })).toMatchObject({ cvsMatched: 1 });
    expect(reviewed).toHaveLength(0);
    // Turned off: what the AI said is deleted, and our own model ranks again.
    await setAiConsent(subId, false);
    expect((await sql`select count(*)::int as n from cv_job_reviews where subscriber_id = ${subId}`)[0].n).toBe(0);
    await runMatching({ embed: fakeEmbed, ai });
    const own = await cvMatchedJobs(subId, { limit: 10, minScore: 0 });
    expect(own[0].match_reasons.some((r: { level?: string }) => r.level)).toBe(false);
  });

  it("deletes the CV and its matches together", async () => {
    const { deleteCv, getCv } = await import("@/lib/matching/cv");
    await deleteCv(subId);
    expect(await getCv(subId)).toBeNull();
    expect((await sql`select count(*)::int as n from cv_matches where subscriber_id = ${subId}`)[0].n).toBe(0);
  });
});
