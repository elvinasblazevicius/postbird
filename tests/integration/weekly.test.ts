/**
 * The free weekly email against a real database: sign-up and confirmation
 * store the one saved search, the Monday send lists only that search's new
 * matches, nothing goes out without matches, subscribers with a plan never get
 * it, and free subscribers keep one saved search.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables
 * are emptied). Email sending (Resend) is replaced by a stub.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

type Sent = { to: string; subject: string; text: string; html: string; headers?: Record<string, string>; key?: string };

describe.skipIf(!TEST_DB)("free weekly email (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let digest: typeof import("@/lib/digest");
  let subscribers: typeof import("@/lib/subscribers");
  let saved: typeof import("@/lib/saved-searches");
  let email: typeof import("@/lib/email");
  const sent: Sent[] = [];
  let seq = 0;

  // This week's Monday, 06:23 UTC (the scheduled run), and the days after it.
  let monday: Date;
  let tuesday: Date;
  let wednesday: Date;
  let thursday: Date;

  async function addJob(title: string, firstSeenHoursAgo: number, extra: { demo?: boolean; deadline?: string | null; org?: string } = {}) {
    const slug = `${title.toLowerCase().replace(/\W+/g, "-")}-${++seq}`;
    await sql`
      insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, is_demo, deadline, first_seen_at, published_at)
      values (${slug}, ${title}, (select id from organizations where slug = ${extra.org ?? "weekly-agency"}), ${`https://example.org/${slug}`}, 'example.org',
              ${`hash-${slug}`}, 'active', ${extra.demo ?? false}, ${extra.deadline === undefined ? null : extra.deadline},
              now() - make_interval(hours => ${firstSeenHoursAgo}), now() - make_interval(hours => ${firstSeenHoursAgo}))`;
  }

  /** A confirmed free subscriber of the weekly email, with an optional saved search. */
  async function freeSub(addr: string, search: string | null, billing = "none"): Promise<number> {
    const [{ id }] = await sql`
      insert into subscribers (email, status, wants_alerts, weekly_email, billing_status, unsubscribe_token, confirmed_at)
      values (${addr}, 'confirmed', true, true, ${billing}, ${`unsub-${addr}`}, now()) returning id::int as id`;
    if (search !== null) await sql`insert into saved_searches (subscriber_id, search, label) values (${id}, ${search}, ${search || "All new vacancies"})`;
    return id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.RESEND_API_KEY = "re_test_stub";
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    // Billing live, so the weekly email offers the free trial.
    process.env.NEXT_PUBLIC_STRIPE_PRICE_MONTHLY = "price_monthlyUnused1";
    process.env.NEXT_PUBLIC_STRIPE_PRICE_QUARTERLY = "price_quarterlyUnused1";
    process.env.STRIPE_SECRET_KEY = "rk_test_0123456789";

    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("https://api.resend.com/")) {
        const body = JSON.parse(String(init?.body ?? "null"));
        const key = (init?.headers as Record<string, string> | undefined)?.["Idempotency-Key"];
        for (const m of Array.isArray(body) ? body : [body]) sent.push({ to: m.to[0], subject: m.subject, text: m.text, html: m.html, headers: m.headers, key });
        return new Response(JSON.stringify({ id: "stub" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      // Stripe: the checkout page a continue link prepares.
      if (u === "https://api.stripe.com/v1/checkout/sessions") return Response.json({ id: "cs_test_weekly", url: "https://checkout.stripe.com/c/pay/cs_test_weekly" });
      throw new Error(`unexpected fetch in test: ${u}`);
    });

    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
      await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    }
    await sql.unsafe(`truncate subscribers, saved_searches, paddle_checkouts, paddle_events, events, digests,
      jobs, job_sources, organizations, rate_limits restart identity cascade`);
    await sql`insert into organizations (slug, name, logo_checked_at) values ('weekly-agency', 'Weekly Agency', now()), ('other-agency', 'Other Agency', now())`;
    digest = await import("@/lib/digest");
    subscribers = await import("@/lib/subscribers");
    saved = await import("@/lib/saved-searches");
    email = await import("@/lib/email");

    const [{ now }] = await sql`select now() as now`;
    monday = new Date(digest.weekStart(new Date(now)).getTime() + (6 * 60 + 23) * 60_000);
    tuesday = new Date(monday.getTime() + 86_400_000);
    wednesday = new Date(monday.getTime() + 2 * 86_400_000);
    thursday = new Date(monday.getTime() + 3 * 86_400_000);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql?.end();
  });

  beforeEach(async () => {
    sent.length = 0;
    await sql`update locks set locked_until = null, holder = null`;
    await sql`truncate digests restart identity`;
    await sql`truncate subscribers, saved_searches, paddle_checkouts, rate_limits restart identity cascade`;
    await sql`delete from jobs`;
  });

  describe("sign-up and saved search", () => {
    it("stores nothing until the address is confirmed, then keeps the chosen search as the one saved search", async () => {
      const res = await subscribers.signup({ email: "Free.Person@Example.org", kind: "alerts", weeklySearch: "q=nurse&org=weekly-agency", preferences: { search: "q=nurse&org=weekly-agency" } });
      expect(res).toEqual({ ok: true, state: "check_email" });
      expect(sent).toHaveLength(1);
      expect(sent[0].text).toContain("free weekly email");
      const [pending] = await sql`select id::int as id, status, weekly_email, confirm_token from subscribers where email = 'free.person@example.org'`;
      expect(pending).toMatchObject({ status: "pending", weekly_email: false });
      expect(await sql`select 1 from saved_searches where subscriber_id = ${pending.id}`).toHaveLength(0);

      const confirmed = await subscribers.confirmSubscriber(pending.confirm_token);
      expect(confirmed).toMatchObject({ ok: true, weekly: true, paidPlan: false });
      const [after] = await sql`select status, weekly_email from subscribers where id = ${pending.id}`;
      expect(after).toMatchObject({ status: "confirmed", weekly_email: true });
      const searches = await sql`select search, label from saved_searches where subscriber_id = ${pending.id}`;
      expect(searches.map((r: { search: string }) => r.search)).toEqual(["q=nurse&org=weekly-agency"]);
      expect(searches[0].label).toBe("“nurse”, at Weekly Agency");
    });

    it("signing up again with another search changes nothing before it is confirmed, then follows the new one", async () => {
      const id = await freeSub("again@example.org", "q=nurse");
      await subscribers.signup({ email: "again@example.org", kind: "alerts", weeklySearch: "q=pilot" });
      // Nothing changes before the owner confirms.
      expect((await sql`select search from saved_searches where subscriber_id = ${id}`).map((r: { search: string }) => r.search)).toEqual(["q=nurse"]);
      const [{ confirm_token }] = await sql`select confirm_token from subscribers where id = ${id}`;
      await subscribers.confirmSubscriber(confirm_token);
      expect((await sql`select search from saved_searches where subscriber_id = ${id} order by created_at, id`).map((r: { search: string }) => r.search)).toEqual(["q=pilot"]);
    });

    it("choosing nothing means the week's newest vacancies ('' saved)", async () => {
      await subscribers.signup({ email: "any@example.org", kind: "alerts", weeklySearch: "" });
      const [{ id, confirm_token }] = await sql`select id::int as id, confirm_token from subscribers where email = 'any@example.org'`;
      await subscribers.confirmSubscriber(confirm_token);
      expect((await sql`select search from saved_searches where subscriber_id = ${id}`).map((r: { search: string }) => r.search)).toEqual([""]);
    });

    it("an early-access sign-up does not switch the weekly email on", async () => {
      await subscribers.signup({ email: "early@example.org", kind: "waitlist", weeklySearch: "q=nurse" });
      const [{ id, confirm_token }] = await sql`select id::int as id, confirm_token from subscribers where email = 'early@example.org'`;
      const res = await subscribers.confirmSubscriber(confirm_token);
      expect(res).toMatchObject({ ok: true, weekly: false });
      expect((await sql`select weekly_email from subscribers where id = ${id}`)[0].weekly_email).toBe(false);
      expect(await sql`select 1 from saved_searches where subscriber_id = ${id}`).toHaveLength(0);
    });

    const list = async (id: number) => (await saved.listSavedSearches(id)).map((x) => `${x.search}${x.paused ? " paused" : ""}`);
    const plan = (id: number, status: string) => sql`update subscribers set billing_status = ${status} where id = ${id}`;

    it("the free plan follows one search, Premium up to 50, and people from before the change keep 50", async () => {
      const id = await freeSub("limit@example.org", "q=nurse");
      expect(await saved.addSavedSearch(id, "q=clerk")).toMatchObject({ ok: false, error: "The free plan follows one search.", follows: "q=nurse" });
      expect(await saved.addSavedSearch(id, "q=nurse")).toEqual({ ok: true, added: false });
      // Swapped for another: the name goes with it.
      const [own] = await saved.listSavedSearches(id);
      await saved.renameSavedSearch(id, own.id, "Nursing");
      expect(await saved.followSearch(id, "q=clerk")).toBe("Nursing");
      expect(await saved.listSavedSearches(id)).toMatchObject([{ id: own.id, search: "q=clerk", name: null, paused: false }]);
      await plan(id, "active");
      for (let i = 2; i <= 50; i++) expect((await saved.addSavedSearch(id, `q=role${i}`)).ok).toBe(true);
      const tooMany = await saved.addSavedSearch(id, "q=onemore");
      expect(!tooMany.ok && [tooMany.error.includes("50 saved searches"), tooMany.follows]).toEqual([true, undefined]);
      const early = await freeSub("early@example.org", "q=nurse");
      await sql`update subscribers set early_member = true where id = ${early}`;
      expect(await saved.addSavedSearch(early, "q=clerk")).toEqual({ ok: true, added: true });
      expect(await list(early)).toEqual(["q=nurse", "q=clerk"]);
    });

    it("after Premium ends nothing is lost: the others are paused, one can be chosen, and Undo brings back any", async () => {
      const id = await freeSub("ended2@example.org", "q=a1");
      await plan(id, "active");
      await saved.addSavedSearch(id, "q=b1");
      await saved.addSavedSearch(id, "q=c1");
      await plan(id, "canceled");
      expect(await list(id)).toEqual(["q=a1", "q=b1 paused", "q=c1 paused"]);
      expect(await saved.addSavedSearch(id, "q=c1")).toMatchObject({ ok: false, follows: "q=a1" });
      await saved.followSearch(id, "q=c1");
      expect(await list(id)).toEqual(["q=c1", "q=a1 paused", "q=b1 paused"]);
      // A new search joins in front; the ones from Premium stay.
      await saved.followSearch(id, "q=d1");
      expect(await list(id)).toEqual(["q=d1", "q=c1 paused", "q=a1 paused", "q=b1 paused"]);
      // Remove and Undo, for the followed one and a paused one: each comes back in its place.
      for (const which of [0, 2]) {
        const before = await saved.listSavedSearches(id);
        await saved.removeSavedSearch(id, before[which].id);
        expect(await saved.restoreSavedSearch(id, before[which].search, "Mine", new Date(before[which].created_at.toISOString()))).toEqual({ ok: true });
        expect(await list(id)).toEqual(["q=d1", "q=c1 paused", "q=a1 paused", "q=b1 paused"]);
      }
      // Editing the followed one into a paused one: the free plan follows that one.
      const [first] = await saved.listSavedSearches(id);
      expect(await saved.replaceSavedSearch(id, first.id, "q=b1")).toMatchObject({ ok: true, merged: true });
      expect(await list(id)).toEqual(["q=b1", "q=c1 paused", "q=a1 paused"]);
    });

    it("signing up again with another search takes the free plan's place, asked first on the page; without a search the old one stays", async () => {
      const id = await freeSub("again@example.org", "q=nurse");
      const again = async (search: string) => {
        await sql`update subscribers set confirm_sent_at = null where id = ${id}`;
        await subscribers.signup({ email: "again@example.org", kind: "alerts", weeklySearch: search });
        const [{ confirm_token }] = await sql`select confirm_token from subscribers where id = ${id}`;
        const sub = await subscribers.findByConfirmToken(confirm_token);
        const asks = await saved.wouldReplace(id, sub!.weekly_search!);
        return { asks, ...(await subscribers.confirmSubscriber(confirm_token)) };
      };
      expect(await again("q=doctor")).toMatchObject({ ok: true, asks: "q=nurse", search: { replaced: "q=nurse" } });
      expect(await again("q=doctor")).toMatchObject({ ok: true, asks: null, search: {} });
      expect(await again("")).toMatchObject({ ok: true, asks: null, search: { kept: "“doctor”" } });
      expect(await list(id)).toEqual(["q=doctor"]);
      // Following every new vacancy is a choice too: replacing it is asked and said.
      const all = await freeSub("everything@example.org", "");
      expect(await saved.wouldReplace(all, "q=doctor")).toBe("All new vacancies");
      // People from before the change have room: nothing is replaced.
      await sql`update subscribers set early_member = true where id = ${id}`;
      expect(await again("q=midwife")).toMatchObject({ ok: true, asks: null, search: {} });
      expect(await list(id)).toEqual(["q=doctor", "q=midwife"]);
    });

    it("after Premium ends, the weekly email covers the followed search only and says the others are paused", async () => {
      const id = await freeSub("ended@example.org", "q=nurse");
      await plan(id, "active");
      await saved.addSavedSearch(id, "q=accountant");
      await saved.addSavedSearch(id, "q=driver");
      await plan(id, "canceled");
      await addJob("Nurse coordinator", 2);
      await addJob("Accountant", 1);
      expect(await digest.sendFirstMatches(id)).toBe("sent");
      expect(sent[0].text).toContain("Nurse coordinator");
      expect(sent[0].text).not.toMatch(/^Accountant/m);
      expect(sent[0].text).toContain("2 more of your saved searches are paused");
    });
  });

  describe("first email, right after confirming", () => {
    it("sends the past week's open matches once, and Monday's email lists only what came after", async () => {
      const id = await freeSub("first@example.org", "q=nurse");
      await addJob("Nurse coordinator", 2);
      await addJob("Nurse old", 24 * 9);
      await addJob("Accountant", 1);
      expect(await digest.sendFirstMatches(id)).toBe("sent");
      expect(sent).toHaveLength(1);
      const m = sent[0];
      expect(m.to).toBe("first@example.org");
      expect(m.subject).toBe("Your first matches: 1 vacancy for your search");
      expect(m.key).toBe(`first-weekly:${id}`);
      expect(m.text).toContain("Your first matches on");
      expect(m.text).toContain("Listed in the past week and still open, for your search: q=nurse. After this, your email comes on Mondays, and only when there are new matches.");
      expect(m.text).toContain("Nurse coordinator");
      expect(m.text).not.toMatch(/Nurse old|Accountant|closed before this email/);
      expect(m.text).toContain("/alerts/manage?token=unsub-first@example.org");
      expect(m.headers?.["List-Unsubscribe"]).toContain("/api/unsubscribe?token=");
      // Once only: a second confirmation, or a double click, sends nothing.
      expect(await digest.sendFirstMatches(id)).toBe("skipped");
      expect(sent).toHaveLength(1);
      // This week's email is the first one; the next lists only what was listed after it.
      await digest.runDigest({ at: monday });
      expect(sent).toHaveLength(1);
      await addJob("Nurse later", 0);
      await sql`update subscribers set last_digest_at = last_digest_at - interval '8 days' where id = ${id}`;
      await sql`truncate digests restart identity`;
      await digest.runDigest({ at: monday });
      expect(sent).toHaveLength(2);
      expect(sent[1].text).toContain("Nurse later");
      expect(sent[1].text).not.toContain("Nurse coordinator");
    });

    it("sends nothing without a match, or to someone with a plan or an earlier weekly email, and leaves Monday's email as it was", async () => {
      const none = await freeSub("none@example.org", "q=pilot");
      await addJob("Nurse coordinator", 2);
      expect(await digest.sendFirstMatches(none)).toBe("empty");
      expect((await sql`select last_digest_at from subscribers where id = ${none}`)[0].last_digest_at).toBeNull();
      const paid = await freeSub("paid@example.org", "q=nurse", "active");
      expect(await digest.sendFirstMatches(paid)).toBe("skipped");
      const before = await freeSub("before@example.org", "q=nurse");
      await sql`update subscribers set last_digest_at = now() - interval '30 days' where id = ${before}`;
      expect(await digest.sendFirstMatches(before)).toBe("skipped");
      expect(sent).toHaveLength(0);
    });

    it("a failed send is undone, so Monday's email still covers the week", async () => {
      const id = await freeSub("fail@example.org", "q=nurse");
      await addJob("Nurse coordinator", 2);
      const spy = vi.spyOn(email, "sendEmail").mockResolvedValueOnce({ ok: false, error: "boom" });
      expect(await digest.sendFirstMatches(id)).toBe("failed");
      spy.mockRestore();
      expect((await sql`select last_digest_at from subscribers where id = ${id}`)[0].last_digest_at).toBeNull();
      expect((await sql`select last_sent_at from saved_searches where subscriber_id = ${id}`)[0].last_sent_at).toBeNull();
    });
  });

  describe("matches that closed before the weekly email", () => {
    /** A vacancy that was listed on the site `listedHoursAgo` hours ago and whose closing date passed two days ago
     *  (yesterday's can still be open in US Pacific time, src/lib/open-day.ts, before 08:00 UTC). */
    async function addClosed(title: string, listedHoursAgo: number, extra: { listed?: boolean; status?: string } = {}) {
      const slug = `${title.toLowerCase().replace(/\W+/g, "-")}-${++seq}`;
      await sql`
        insert into jobs (slug, title, organization_id, apply_url, apply_host, url_hash, status, deadline, first_seen_at, published_at, listed_at)
        values (${slug}, ${title}, (select id from organizations where slug = 'weekly-agency'), ${`https://example.org/${slug}`}, 'example.org',
                ${`hash-${slug}`}, ${extra.status ?? "expired"}, ((now() at time zone 'utc')::date - 2),
                now() - make_interval(hours => ${listedHoursAgo}), now() - make_interval(hours => ${listedHoursAgo}),
                ${extra.listed === false ? null : sql`now() - make_interval(hours => ${listedHoursAgo})`})`;
    }

    it("says how many, counted once each and never one that is open again or was never shown", async () => {
      await freeSub("closed@example.org", "q=nurse");
      await addJob("Nurse coordinator", 2);
      await addClosed("Nurse advisor", 72);
      await addClosed("Nurse advisor", 70); // the employer's second copy of the same vacancy
      await addClosed("Nurse midwife", 60, { status: "active" }); // closing date passed, not yet marked by the import
      await addClosed("Nurse reposted", 72);
      await addJob("Nurse reposted", 5); // open again as a new copy
      await addClosed("Nurse never shown", 72, { listed: false });
      await addClosed("Nurse long ago", 24 * 9);
      await addClosed("Accountant", 72);
      await digest.runDigest({ at: monday });
      expect(sent).toHaveLength(1);
      expect(sent[0].text).toContain("2 more vacancies matched your search this past week but closed before this email. Premium sends new matches every day");
      expect(sent[0].text).not.toContain("Some vacancies close within days");
    });

    it("keeps the usual line when none closed", async () => {
      await freeSub("open@example.org", "q=nurse");
      await addJob("Nurse coordinator", 2);
      await digest.runDigest({ at: monday });
      expect(sent[0].text).toContain("Some vacancies close within days of being posted, before the next weekly email.");
    });
  });

  describe("catching up", () => {
    it("someone emailed before gets what was listed since that email, even a little over a week back; a new subscriber gets one week", async () => {
      const earlier = await freeSub("earlier@example.org", "q=nurse");
      await sql`update subscribers set last_digest_at = now() - interval '7 days 6 hours' where id = ${earlier}`;
      await freeSub("new@example.org", "q=nurse");
      await addJob("Nurse in the gap", 24 * 7 + 3);
      await addJob("Nurse coordinator", 2);
      await addJob("Nurse before that email", 24 * 7 + 9);
      await digest.runDigest({ at: monday });
      const to = (addr: string) => sent.find((m) => m.to === addr)!;
      expect(to("earlier@example.org").text).toContain("Nurse in the gap");
      expect(to("earlier@example.org").text).not.toContain("Nurse before that email");
      expect(to("new@example.org").text).toContain("Nurse coordinator");
      expect(to("new@example.org").text).not.toMatch(/Nurse in the gap|Nurse before that email/);
    });
  });

  describe("Monday send", () => {
    it("a free subscriber with several saved searches gets one email with a section for each", async () => {
      const id = await freeSub("many@example.org", "q=nurse");
      await sql`update subscribers set early_member = true where id = ${id}`; // from before the one-search limit
      expect((await saved.addSavedSearch(id, "q=pilot")).ok).toBe(true);
      await addJob("Nurse coordinator", 2);
      await addJob("Pilot instructor", 3);
      await addJob("Accountant", 1);
      const res = await digest.runDigest({ at: monday });
      expect(res).toMatchObject({ status: "sent", recipients: 1, sent: 1 });
      expect(sent).toHaveLength(1);
      expect(sent[0].subject).toBe("2 new vacancies match your searches this week");
      expect(sent[0].text).toContain("Nurse coordinator");
      expect(sent[0].text).toContain("Pilot instructor");
      expect(sent[0].text).not.toContain("Accountant");
      // Both searches' windows move on.
      expect((await sql`select last_sent_at from saved_searches where subscriber_id = ${id}`).every((r: { last_sent_at: Date | null }) => r.last_sent_at !== null)).toBe(true);
    });

    it("a free subscriber with a saved search gets only the past week's new, open matches", async () => {
      const id = await freeSub("nurse@example.org", "q=nurse");
      await addJob("Nurse coordinator", 2);
      await addJob("Senior nurse", 24 * 5);
      await addJob("Nurse trainer (demo)", 1, { demo: true });
      await addJob("Nurse closed", 1, { deadline: "2020-01-01" });
      await addJob("Accountant", 1);
      await addJob("Nurse old", 24 * 9);

      const res = await digest.runDigest({ at: monday });
      expect(res).toMatchObject({ status: "sent", recipients: 1, sent: 1, failed: 0, empty: 0 });
      expect(sent).toHaveLength(1);
      const m = sent[0];
      expect(m.to).toBe("nurse@example.org");
      expect(m.subject).toBe("2 new vacancies match your search this week");
      expect(m.text).toContain("Nurse coordinator");
      expect(m.text).toContain("Senior nurse");
      expect(m.text).not.toMatch(/demo|Nurse closed|Accountant|Nurse old/);
      // One calm line about daily alerts, with the search filled in, and the usual links.
      expect(m.text).toContain("Some vacancies close within days of being posted, before the next weekly email. Premium sends new matches every day, reminds you before vacancies you saved close and uses AI to check each vacancy's requirements against your CV. Start a 14-day free trial: http://localhost:3000/pricing/trial?search=q%3Dnurse&");
      expect(m.text).toContain("/alerts/manage?token=");
      expect(m.text).not.toContain("/account?t=");
      expect(m.headers?.["List-Unsubscribe"]).toContain("/api/unsubscribe?token=");
      // The idempotency key is built from the recipient's id for this week.
      const week = digest.isoWeekKey(monday);
      expect(m.key).toBe(email.batchKey(`digest:${week}`, [`digest:${week}:${id}`]));

      const [row] = await sql`select last_digest_at from subscribers where id = ${id}`;
      const [d] = await sql`select status, started_at from digests where period_key = ${week}`;
      expect(d.status).toBe("done");
      expect(new Date(row.last_digest_at).getTime()).toBe(new Date(d.started_at).getTime());
      expect((await sql`select last_sent_at from saved_searches where subscriber_id = ${id}`)[0].last_sent_at).not.toBeNull();
    });

    it("with a server secret, the upgrade link is a single-use checkout link for the address, the same on a retry", async () => {
      process.env.ANALYTICS_SALT = "test-weekly-salt-0123456789";
      try {
        const links = await import("@/lib/billing/checkout-links");
        const id = await freeSub("upgrade@example.org", "q=nurse");
        await addJob("Nurse coordinator", 2);
        await digest.runDigest({ at: monday });
        expect(sent).toHaveLength(1);
        const token = sent[0].text.match(/Start a 14-day free trial: http:\/\/localhost:3000\/account\/continue\?token=([\w-]+)/)![1];
        expect(sent[0].text).not.toContain("/pricing/trial");
        expect(await links.findCheckoutLink(token)).toEqual({ email: "upgrade@example.org", plan: "quarterly", state: "new" });
        const [row] = await sql`select search, expires_at > now() + interval '6 days' as week from checkout_links where subscriber_id = ${id}`;
        expect(row).toEqual({ search: "q=nurse", week: true });
        // A retry of the same week builds the same message (Resend refuses a key reused for a different one).
        const again = await links.weeklyCheckoutLinks(digest.isoWeekKey(monday), [{ subscriberId: id, search: "q=nurse" }]);
        expect(again.get(id)).toBe(token);
        expect(await sql`select 1 from checkout_links where subscriber_id = ${id}`).toHaveLength(1);
        // Single use: once the checkout is prepared, the link is spent, and a retry doesn't revive it.
        expect(await links.continueCheckout(token, "monthly")).toMatchObject({ ok: true, trial: true });
        await links.weeklyCheckoutLinks(digest.isoWeekKey(monday), [{ subscriberId: id, search: "q=nurse" }]);
        expect(await links.findCheckoutLink(token)).toBeNull();
      } finally {
        delete process.env.ANALYTICS_SALT;
      }
    });

    it("lists at most 10 with a See all link and the total in the subject", async () => {
      await freeSub("many@example.org", "q=nurse");
      for (let i = 0; i < 14; i++) await addJob(`Nurse number ${i}`, i + 1);
      await digest.runDigest({ at: monday });
      expect(sent).toHaveLength(1);
      expect(sent[0].subject).toBe("14 new vacancies match your search this week");
      expect((sent[0].text.match(/^Nurse number/gm) ?? []).length).toBe(10);
      expect(sent[0].text).toMatch(/See all 14: http:\/\/localhost:3000\/jobs\?q=nurse&posted=7&utm_source=digest/);
    });

    it("sends nothing when there are no new matches that week", async () => {
      const id = await freeSub("quiet@example.org", "q=astronaut");
      await addJob("Nurse coordinator", 2);
      const res = await digest.runDigest({ at: monday });
      expect(res).toMatchObject({ sent: 0, empty: 1, recipients: 0 });
      expect(sent).toHaveLength(0);
      expect((await sql`select last_digest_at from subscribers where id = ${id}`)[0].last_digest_at).toBeNull();
    });

    it("without a saved search, the subscriber gets the week's newest vacancies", async () => {
      await freeSub("everything@example.org", null);
      await addJob("Nurse coordinator", 2);
      await addJob("Accountant", 3);
      await digest.runDigest({ at: monday });
      expect(sent).toHaveLength(1);
      expect(sent[0].subject).toBe("2 new international vacancies this week");
      expect(sent[0].text).toContain("Accountant");
    });

    it("subscribers with a plan never get the weekly email, even if they once signed up for it", async () => {
      for (const b of ["trialing", "active", "past_due", "paused"]) await freeSub(`paid-${b}@example.org`, "q=nurse", b);
      await freeSub("free@example.org", "q=nurse");
      await freeSub("gone@example.org", "q=nurse", "canceled"); // plan ended, had signed up for the weekly email
      await sql`insert into subscribers (email, status, wants_alerts, billing_status, unsubscribe_token) values ('paid-only@example.org', 'confirmed', true, 'none', 'unsub-paid-only')`;
      await addJob("Nurse coordinator", 2);
      await digest.runDigest({ at: monday });
      expect(sent.map((m) => m.to).sort()).toEqual(["free@example.org", "gone@example.org"]);
    });

    it("starts Monday to Wednesday only, once a week per subscriber; later runs only retry, never resend", async () => {
      await freeSub("weekly@example.org", "q=nurse");
      await addJob("Nurse coordinator", 2);
      // Thursday to Sunday never start a week's email.
      for (const d of [3, 4, 5, 6]) {
        const late = await digest.runDigest({ at: new Date(monday.getTime() + d * 86_400_000) });
        expect(late.status).toBe("skipped");
        expect(late.message).toMatch(/Mondays/);
      }
      expect(sent).toHaveLength(0);

      expect((await digest.runDigest({ at: monday })).sent).toBe(1);
      await addJob("Nurse adviser", 0);
      const again = await digest.runDigest({ at: tuesday });
      expect(again.message).toMatch(/already sent/);
      // The admin's "send now" skips the day rule but never sends a second email in the same week.
      const forced = await digest.runDigest({ at: tuesday, force: true });
      expect(forced.sent).toBe(0);
      expect(sent).toHaveLength(1);
    });

    it("a missed Monday starts the week on Tuesday or Wednesday, still once per subscriber", async () => {
      await freeSub("missed@example.org", "q=nurse");
      await addJob("Nurse coordinator", 2);
      const tue = await digest.runDigest({ at: tuesday });
      expect(tue).toMatchObject({ status: "sent", sent: 1 });
      expect(sent.map((m) => m.to)).toEqual(["missed@example.org"]);
      // Later runs that week (Wednesday, Thursday) see the week as done.
      await addJob("Nurse adviser", 0);
      expect((await digest.runDigest({ at: wednesday })).message).toMatch(/already sent/);
      expect((await digest.runDigest({ at: thursday })).message).toMatch(/already sent/);
      expect(sent).toHaveLength(1);

      // A week first run on Wednesday starts too.
      await sql`truncate digests restart identity`;
      await sql`update subscribers set last_digest_at = null`;
      sent.length = 0;
      expect((await digest.runDigest({ at: wednesday })).sent).toBe(1);
    });

    it("a Monday run that failed is retried later in the week with the same window and key", async () => {
      await freeSub("retry@example.org", "q=nurse");
      await addJob("Nurse coordinator", 2);
      // Monday: Resend is down.
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ name: "internal_server_error", message: "down" }), { status: 500 }));
      const failed = await digest.runDigest({ at: monday });
      expect(failed).toMatchObject({ status: "failed", sent: 0, failed: 1 });
      vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "null"));
        const key = (init?.headers as Record<string, string> | undefined)?.["Idempotency-Key"];
        for (const m of body) sent.push({ to: m.to[0], subject: m.subject, text: m.text, html: m.html, headers: m.headers, key });
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      });
      // A vacancy first seen after Monday's cut-off waits for next week.
      await addJob("Nurse adviser", 0);
      const retry = await digest.runDigest({ at: tuesday });
      expect(retry).toMatchObject({ status: "sent", sent: 1 });
      expect(sent[0].text).toContain("Nurse coordinator");
      expect(sent[0].text).not.toContain("Nurse adviser");
    });
  });

  describe("retention", () => {
    it("keeps an ended plan's address while it still gets the free weekly email", async () => {
      const kept = await freeSub("kept@example.org", "q=nurse", "canceled");
      await sql`update subscribers set canceled_at = now() - interval '40 days' where id = ${kept}`;
      const gone = (await sql`
        insert into subscribers (email, status, billing_status, canceled_at, unsubscribe_token)
        values ('ended@example.org', 'confirmed', 'canceled', now() - interval '40 days', 'unsub-ended') returning id::int as id`)[0].id;
      await subscribers.purgeStaleSubscribers();
      expect(await sql`select 1 from subscribers where id = ${kept}`).toHaveLength(1);
      expect(await sql`select 1 from subscribers where id = ${gone}`).toHaveLength(0);
    });
  });
});
