/**
 * The admin panel's figures against a real database: the funnel and the paid-plan figures (counted from kept
 * events, before and after ended plans' rows are deleted), searches without results, the filters used (as the
 * site's own tracking address stores them), email clicks by kind, saved searches, quiet feeds, the once-a-day
 * confirmation emails, the subscriber list's filters, email problems, AI spend and the unread-feedback count.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database (tables are emptied).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("admin figures (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let insights: typeof import("@/app/admin/insights");
  let periods: typeof import("@/app/admin/period");
  let feedsHealth: typeof import("@/app/admin/feeds-health");
  let confirmations: typeof import("@/app/admin/confirmations");
  let subscriberList: typeof import("@/app/admin/subscriber-list");
  let feedbackSeen: typeof import("@/app/admin/feedback-seen");
  let aiSpend: typeof import("@/app/admin/ai-spend");
  let n = 0;

  const event = (type: string, daysAgo: number, extra: { visitor?: string; props?: unknown; referrer?: string; jobId?: number } = {}) => sql`
    insert into events (type, created_at, visitor, referrer, props, job_id)
    values (${type}, now() - make_interval(days => ${daysAgo}, mins => 5), ${extra.visitor ?? null}, ${extra.referrer ?? null}, ${extra.props ? sql.json(extra.props) : null}, ${extra.jobId ?? null})`;
  /** A subscriber; times are given in days from now (negative: in the past). */
  const subscriber = async (o: { status?: string; billing?: string; interval?: string | null; gift?: boolean; trialEnds?: number | null; canceled?: number | null; cancelAt?: number | null; sub?: boolean; confirmSent?: number | null; email?: string } = {}) => {
    n += 1;
    const at = (d: number | null | undefined) => (d === null || d === undefined ? null : new Date(Date.now() + d * 86_400_000));
    const [row] = await sql`
      insert into subscribers (email, status, wants_alerts, billing_status, plan_interval, plan_gift, trial_ends_at, canceled_at, cancel_at, paddle_subscription_id, unsubscribe_token, confirm_token, confirm_sent_at, confirmed_at)
      values (${o.email ?? `person${n}@example.org`}, ${o.status ?? "confirmed"}, true, ${o.billing ?? "none"}, ${o.interval ?? null}, ${o.gift ?? false},
              ${at(o.trialEnds)}, ${at(o.canceled)}, ${at(o.cancelAt)}, ${o.sub ? `sub_${String(n).padStart(26, "0")}` : null},
              ${`unsub-token-${String(n).padStart(12, "0")}`}, ${(o.status ?? "confirmed") === "pending" ? `confirm-token-${String(n).padStart(10, "0")}` : null},
              ${o.confirmSent === undefined || o.confirmSent === null ? null : new Date(Date.now() - o.confirmSent * 3_600_000)},
              ${(o.status ?? "confirmed") === "confirmed" ? new Date() : null})
      returning id::int as id`;
    return row.id as number;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    ({ sql } = await import("@/lib/db"));
    insights = await import("@/app/admin/insights");
    periods = await import("@/app/admin/period");
    feedsHealth = await import("@/app/admin/feeds-health");
    confirmations = await import("@/app/admin/confirmations");
    subscriberList = await import("@/app/admin/subscriber-list");
    feedbackSeen = await import("@/app/admin/feedback-seen");
    aiSpend = await import("@/app/admin/ai-spend");
    // The two columns of migration 055 (on the main line already; this branch's database may not have them yet).
    await sql.unsafe("alter table subscribers add column if not exists email_problem text; alter table subscribers add column if not exists email_problem_at timestamptz");
    await sql.unsafe(`truncate subscribers, saved_searches, events, feeds, jobs, job_sources, organizations, feedback restart identity cascade;
      delete from settings where key = 'admin_feedback_seen_at'`);
  });
  afterAll(async () => { await sql?.end?.(); });

  describe("the funnel", () => {
    beforeAll(async () => {
      // 30-day window: 5 visits (one person on two days counts twice), 3 sign-ups, 2 confirmed, 2 trials.
      await event("pageview", 1, { visitor: "a-day1" });
      await event("pageview", 1, { visitor: "a-day1" }); // the same visitor again that day: still one visit
      await event("pageview", 2, { visitor: "a-day2" });
      await event("pageview", 3, { visitor: "b", props: { campaign: { fbclid: "x" } } });
      await event("pageview", 3, { visitor: "c", referrer: "l.facebook.com" });
      await event("pageview", 4, { visitor: "d", referrer: "google.com" });
      await event("pageview", 45, { visitor: "old" }); // outside 30 days
      for (const d of [1, 2, 3]) await event("alert_signup", d);
      await event("alert_signup", 40);
      for (const d of [1, 2]) await event("alert_confirmed", d);
      for (const d of [2, 5]) await event("trial_started", d, { props: d === 2 ? { campaign: { fbclid: "x" } } : {} });
      await event("premium_cta_click", 1);

      await subscriber({ status: "pending" });
      await subscriber({ status: "unsubscribed" });
      await subscriber({}); // free, confirmed
      await subscriber({ billing: "trialing", interval: "month", trialEnds: 9, sub: true });
      await subscriber({ billing: "trialing", interval: "quarter", trialEnds: 3, cancelAt: 3, sub: true }); // set to end
      await subscriber({ billing: "active", interval: "quarter", trialEnds: -60, sub: true });
      await subscriber({ billing: "active", interval: null, trialEnds: -70, sub: true }); // a paying plan whose interval isn't known
      await subscriber({ billing: "active", gift: true }); // a free plan: never income
      await subscriber({ billing: "paused", interval: "month", trialEnds: -80, sub: true });
    });

    it("counts each step for the period, and the standing figures separately", async () => {
      const f = await insights.funnelFigures(periods.periodOf("30"));
      expect(f.period).toMatchObject({ visits: 5, signups: 3, confirmed: 2, trials: 2, premiumClicks: 1, paying: 0, ended: 0 });
      expect(f.now).toEqual({
        subscribers: 7, pending: 1, unsubscribed: 1, trialing: 2, trialingMonth: 1, trialingQuarter: 1, paying: 2, payingMonth: 1, payingQuarter: 1, payingUnknown: 1,
        overdue: 1, gifted: 1, ending: 1, endedAllTime: 0,
      });
      // A paying plan with no known interval is income too: counted at the monthly price.
      expect(insights.monthlyRevenue(f.now)).toEqual({ mrr: 16.65, ifTrialsConvert: 16.65, currency: "USD" }); // 9.99 + 19.99 / 3
      const week = await insights.funnelFigures(periods.periodOf("7"));
      const all = await insights.funnelFigures(periods.periodOf("90"));
      expect(all.period).toMatchObject({ visits: 6, signups: 4 });
      // The standing figures don't change with the period.
      expect(all.now).toEqual(week.now);
    });

    it("uses one definition of a visit from an ad: click ID, paid tag, or arriving from Facebook or Instagram", async () => {
      const [r] = await sql`
        select count(distinct visitor) filter (where ${insights.adVisit()})::int as ads,
               count(distinct visitor) filter (where ${insights.adTagged("props->'campaign'")})::int as tagged
        from events where type = 'pageview'`;
      expect(r).toEqual({ ads: 2, tagged: 1 }); // b (click ID) and c (from Facebook); google.com and direct visits aren't
      const [t] = await sql`select count(*)::int as n from events where type = 'trial_started' and ${insights.adTagged("props->'campaign'")}`;
      expect(t.n).toBe(1);
    });
  });

  describe("paid plans, counted from kept events", () => {
    /** The 30-day clean-up (purgeStaleSubscribers): rows of plans that ended over 30 days ago are deleted. */
    const cleanUp = () => sql`delete from subscribers where billing_status = 'canceled' and canceled_at < now() - interval '30 days'`;
    const reset = () => sql.unsafe("truncate subscribers, events restart identity cascade");

    it("trials that became paid: 1 payer, 3 unpaid trials and 1 paid-then-ended give 2 of 5, before and after the clean-up", async () => {
      await reset();
      // Recorded for 50 days. Five trials finished: two were paid for (one of them ended later), three never were.
      for (const d of [70, 65, 60, 55, 24]) await event("trial_started", d);
      await event("first_payment", 50, { props: { plan: "month", sub: "k1" } }); // the paid-then-ended one
      await event("first_payment", 10, { props: { plan: "month", sub: "k2" } }); // the payer
      for (const d of [45, 40, 35]) await event("subscription_canceled", d, { props: { plan: "month", paid: false } });
      await event("subscription_canceled", 3, { props: { plan: "month", paid: true } });
      await subscriber({ billing: "active", interval: "month", trialEnds: -10, sub: true });
      for (const d of [45, 40, 35]) await subscriber({ billing: "canceled", interval: "month", trialEnds: -d, canceled: -d, sub: true });
      await subscriber({ billing: "canceled", interval: "month", trialEnds: -50, canceled: -3, sub: true });

      const check = async () => {
        const f = await insights.funnelFigures(periods.periodOf("30"));
        expect(f.trialOutcome).toMatchObject({ basis: "payments", paid: 2, finished: 5 });
        expect(insights.share(f.trialOutcome.paid, f.trialOutcome.finished)).toBe("40%");
        // The one paid plan that ended, out of the two there were (the payer and it).
        expect(f.churn30).toEqual({ lost: 1, base: 2, complete: true });
        expect(f.period).toMatchObject({ paying: 1, payingComplete: true, payingStillRunning: 0, ended: 1, endedPaid: 1, endedUnpaid: 0, endedUnknown: 0 });
        expect(f.now.endedAllTime).toBe(4);
        const quarter = await insights.funnelFigures(periods.periodOf("90"));
        expect(quarter.period).toMatchObject({ paying: 2, ended: 4, endedPaid: 1, endedUnpaid: 3, endedUnknown: 0 });
        expect(quarter.trialOutcome).toEqual(f.trialOutcome);
      };
      await check();
      // The clean-up deletes the three unpaid trials' rows. Counted from rows, the figure became 2 of 2: 100%.
      expect(await cleanUp()).toHaveLength(0);
      expect((await sql`select count(*)::int as n from subscribers`)[0].n).toBe(2);
      await check();
    });

    it("before those events exist: only trials that ended in the last 30 days, and it says so", async () => {
      await reset();
      // Cancellations recorded the old way, without "paid".
      for (const d of [45, 20, 12, 8, 3]) await event("subscription_canceled", d, { props: { plan: "month" } });
      await subscriber({ billing: "active", interval: "month", trialEnds: -10, sub: true }); // the payer
      for (const d of [20, 12, 8]) await subscriber({ billing: "canceled", interval: "month", trialEnds: -d, canceled: -d, sub: true }); // three unpaid trials
      await subscriber({ billing: "canceled", interval: "month", trialEnds: -50, canceled: -3, sub: true }); // paid, then ended: its trial ended long ago
      await subscriber({ billing: "canceled", interval: "month", trialEnds: -45, canceled: -45, sub: true }); // an old unpaid trial, about to be deleted
      await subscriber({ billing: "past_due", interval: "month", trialEnds: -5, sub: true }); // its first payment failed: finished, not paid
      await subscriber({ billing: "trialing", interval: "month", trialEnds: 6, sub: true }); // still running: not finished
      await subscriber({ billing: "canceled", interval: "month", trialEnds: 9, canceled: -1, sub: true }); // canceled during the trial

      const check = async () => {
        const f = await insights.funnelFigures(periods.periodOf("30"));
        expect(f.recordedFrom).toBeNull();
        // The payer, the three unpaid trials, the failed first payment and the trial canceled yesterday: 1 of 6 is paying.
        expect(f.trialOutcome).toEqual({ basis: "last30", paid: 1, finished: 6, since: null });
        // Nothing is guessed from dates: an ended plan isn't called paid or unpaid without a record.
        expect(f.period).toMatchObject({ ended: 4, endedPaid: 0, endedUnpaid: 0, endedUnknown: 4, paying: 1, payingComplete: false, payingStillRunning: 1 });
        expect(f.churn30).toMatchObject({ lost: 0, complete: false });
      };
      await check();
      const deleted = await cleanUp();
      expect(deleted.count).toBe(1);
      await check();
    });

    it("switches to the kept events only once they cover 30 days", async () => {
      await reset();
      await event("first_payment", 12, { props: { plan: "month", sub: "k1" } });
      // 5 days back, not 6: just after midnight (admin time) "6 days and 5 minutes ago" falls on the day before the week starts.
      await event("subscription_canceled", 5, { props: { plan: "month", paid: false } });
      await subscriber({ billing: "active", interval: "month", trialEnds: -12, sub: true });
      await subscriber({ billing: "active", interval: "month", trialEnds: -25, sub: true }); // paid before first payments were recorded, still paying
      await subscriber({ billing: "canceled", interval: "month", trialEnds: -6, canceled: -6, sub: true });
      const f = await insights.funnelFigures(periods.periodOf("30"));
      expect(f.recordedFrom).toBeInstanceOf(Date);
      expect(f.trialOutcome).toMatchObject({ basis: "last30", paid: 2, finished: 3 });
      // The recorded first payment, and the earlier one that can only be known because the plan is still paid for.
      expect(f.period).toMatchObject({ paying: 2, payingComplete: false, payingStillRunning: 1, ended: 1, endedUnpaid: 1 });
      const week = await insights.funnelFigures(periods.periodOf("7"));
      expect(week.period).toMatchObject({ paying: 0, payingComplete: true, ended: 1 });
    });
  });

  describe("searches and email clicks", () => {
    /** A search as the site's own tracking address stores it (the POST handler of /api/track, as a browser would call it). */
    const track = async (props: Record<string, unknown>, headers: Record<string, string> = {}) => {
      const { POST } = await import("@/app/api/track/route");
      const res = await POST(new Request("http://localhost/api/track", {
        method: "POST",
        body: JSON.stringify({ type: "search", path: "/jobs", props }),
        headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0", "x-nf-client-connection-ip": `203.0.113.${50 + (n++ % 100)}`, ...headers },
      }));
      expect(res.status).toBe(204);
    };

    beforeAll(async () => {
      await sql.unsafe("truncate subscribers, events, jobs, organizations, rate_limits restart identity cascade");
      await subscriber({ status: "pending" });
      for (let i = 0; i < 5; i++) await subscriber({});
      await sql`insert into organizations (slug, name) values ('unicef', 'UNICEF')`;
      const search = (daysAgo: number, props: Record<string, unknown>) => event("search", daysAgo, { visitor: "s", props });
      // Older searches, in the shapes they were stored in: the visitor's country code in place of the country
      // filter, and nothing for the filters that take several values.
      await search(20, { q: "Hydrologist", results: 0, match: "all" });
      await search(21, { q: "hydrologist ", results: 0, match: "any" });
      await search(22, { q: "driver", country: "VN", category: null, results: 0 });
      await search(23, { q: "nurse", org: "unicef", country: "kenya", grade: "P-3,P-4", results: 0 }); // before countries were recorded: the filter itself
      await search(23, { q: "nurse", results: 12 });
      await search(50, { q: "old", results: 0 });
      // Today's searches, as the site stores them now: the country filter as "place", several values comma-separated.
      for (const row of [
        { q: "nurse", org: "unicef", place: "kenya,uganda", country: "VN", category: "health,communications", type: "Fixed-term", orgtype: "un", results: 0, match: "all" },
        { org: "unicef", region: "africa", place: "kenya", country: "FR", lang: "French", results: 4 },
      ]) await search(1, row);
      const [job] = await sql`
        insert into jobs (slug, title, apply_url, apply_host, url_hash) values ('nurse-1', 'Nurse', 'https://example.org/1', 'example.org', 'h1') returning id::int as id`;
      await event("apply_click", 1, { jobId: job.id, props: { via: "email", email: "alert" } });
      await event("apply_click", 1, { jobId: job.id, props: { via: "email", email: "alert" } });
      await event("job_view", 2, { jobId: job.id, props: { via: "email", email: "digest" } });
      await event("apply_click", 2, { jobId: job.id, props: { via: "email" } }); // an older email: its kind wasn't recorded
      await event("apply_click", 2, { jobId: job.id }); // on the site: not an email click
    });

    it("lists the searches that found nothing, the same keywords together, with their filters in plain words", async () => {
      const z = await insights.zeroResultSearches(periods.periodOf("30").range);
      expect(z.map((r) => [r.q, r.filters, r.n])).toEqual([
        ["hydrologist", [], 2],
        ["nurse", ["Organization: UNICEF", "Country: Kenya, Uganda", "Category: Health, Communications", "Contract: Fixed-term", "Employer type: UN system"], 1],
        // The visitor's own country code is never read as the search's country filter.
        ["driver", [], 1],
        ["nurse", ["Organization: UNICEF", "Country: Kenya", "Grade: P-3, P-4"], 1],
      ]);
      expect(await insights.zeroResultSearches(periods.periodOf("today").range)).toEqual([]);
    });

    it("shows the top keywords with how often they found nothing, every filter used, and since when all of them are recorded", async () => {
      const s = await insights.searchInsights(periods.periodOf("30").range);
      expect(s.keywords).toEqual([{ q: "nurse", n: 3, empty: 2 }, { q: "hydrologist", n: 2, empty: 2 }, { q: "driver", n: 1, empty: 1 }]);
      expect(s.filters.map((f) => `${f.label}: ${f.value} ×${f.n}`)).toEqual([
        "Country: Kenya ×3", "Organization: UNICEF ×3",
        "Category: Communications ×1", "Category: Health ×1", "Country: Uganda ×1", "Grade: P-3 ×1", "Grade: P-4 ×1", "Language: French ×1",
        "Employer type: UN system ×1", "Region: Africa ×1", "Contract: Fixed-term ×1",
      ]);
      // The first search stored the new way (yesterday), not the older ones.
      expect(s.allFiltersSince).toBeInstanceOf(Date);
      expect(Date.now() - s.allFiltersSince!.getTime()).toBeLessThan(2 * 86_400_000);
    });

    it("reads a search exactly as the site's tracking address stores it", async () => {
      await sql`delete from events where type = 'search'`;
      // A browser's search for nurses in Kenya or Uganda, from a visitor the host places in Viet Nam.
      await track({ q: "Nurse", org: "unicef", country: "kenya,uganda", grade: "P-3", results: 0, match: "all" }, { "x-country": "VN" });
      // The same without a known visitor country.
      await track({ q: "nurse", country: "kenya", results: 0 });
      const stored = (await sql`select props from events where type = 'search' order by id`) as { props: Record<string, unknown> }[];
      const z = await insights.zeroResultSearches(periods.periodOf("today").range, 5);
      const s = await insights.searchInsights(periods.periodOf("today").range);
      const countries = s.filters.filter((f) => f.label === "Country").map((f) => `${f.value} ×${f.n}`);
      // Never the visitor's own country, whichever way the row was stored.
      expect(JSON.stringify([z, s.filters])).not.toMatch(/Viet Nam|VN/);
      expect(z.find((r) => r.filters.length === 1)).toMatchObject({ q: "nurse", filters: ["Country: Kenya"], n: 1 });
      expect(s.filters.map((f) => `${f.label}: ${f.value}`)).toEqual(expect.arrayContaining(["Organization: UNICEF", "Grade: P-3", "Country: Kenya"]));
      if (stored[0].props.place !== undefined) {
        // The tracking address keeps the country filter as "place" (the main line): both searches' filters are read.
        expect(stored[0].props).toMatchObject({ place: "kenya,uganda", country: "VN" });
        expect(z.find((r) => r.filters.length === 3)?.filters).toEqual(["Organization: UNICEF", "Country: Kenya, Uganda", "Grade: P-3"]);
        expect(countries).toEqual(["Kenya ×2", "Uganda ×1"]);
        expect(s.allFiltersSince).toBeInstanceOf(Date);
      } else {
        // The tracking address on this branch still lets the visitor's country replace the filter: that search's
        // country filter is lost, and is shown as not filtered by country rather than as "Viet Nam".
        expect(stored[0].props).toMatchObject({ country: "VN" });
        expect(z.find((r) => r.filters.length === 2)?.filters).toEqual(["Organization: UNICEF", "Grade: P-3"]);
        expect(countries).toEqual(["Kenya ×1"]);
      }
    });

    it("splits email clicks by the kind of email", async () => {
      const c = await insights.emailClicks(periods.periodOf("30").range);
      expect(c).toEqual([
        { key: "alert", label: "Daily alert (Premium)", toEmployer: 2, toPage: 0 },
        { key: "digest", label: "Free weekly email", toEmployer: 0, toPage: 1 },
        { key: "closing", label: "Closing reminder", toEmployer: 0, toPage: 0 },
        { key: "unknown", label: "Email type not recorded", toEmployer: 1, toPage: 0 },
      ]);
    });

    it("sums up saved searches in plain words, confirmed subscribers only", async () => {
      const ids = (await sql`select id::int as id, status from subscribers order by id`) as { id: number; status: string }[];
      const confirmed = ids.filter((s) => s.status === "confirmed").map((s) => s.id);
      const pending = ids.find((s) => s.status === "pending")!.id;
      await sql`insert into saved_searches (subscriber_id, search) values (${confirmed[0]}, 'q=health&org=unicef'), (${confirmed[1]}, 'q=health&org=unicef'), (${confirmed[2]}, 'country=kenya'), (${confirmed[3]}, ''), (${pending}, 'q=ignored')`;
      const s = await insights.savedSearchSummary(async (q) => `described ${q}`);
      // Counted on their own (not summed from the list of different searches, which stops at 500).
      expect(s.total).toBe(4);
      expect(s.subscribers).toBe(4);
      expect(s.top).toEqual([{ text: "described q=health&org=unicef", n: 2 }, { text: "Every new vacancy", n: 1 }, { text: "described country=kenya", n: 1 }]);
      expect(s.parts.map((p) => `${p.label} ${p.value} ×${p.n}`)).toEqual(["Keyword “health” ×2", "Organization UNICEF ×2", "Country Kenya ×1"]);
    });
  });

  describe("feeds that have gone quiet", () => {
    it("lists an active feed that reads fine but brings nothing new, and one that has been empty", async () => {
      const feed = async (name: string, o: { status?: string; items?: number; active?: boolean; createdDaysAgo?: number } = {}) => (await sql`
        insert into feeds (name, url, is_active, last_synced_at, last_status, last_item_count, created_at)
        values (${name}, ${`https://example.org/${name}`}, ${o.active ?? true}, now(), ${o.status ?? "ok"}, ${o.items ?? 20}, now() - make_interval(days => ${o.createdDaysAgo ?? 100}))
        returning id::int as id`)[0].id as number;
      let j = 100;
      const source = async (feedId: number, firstDaysAgo: number, lastSeenHoursAgo = 1) => {
        j += 1;
        const [job] = await sql`insert into jobs (slug, title, apply_url, apply_host, url_hash) values (${`j-${j}`}, 'Officer', ${`https://example.org/j/${j}`}, 'example.org', ${`hash-${j}`}) returning id`;
        await sql`insert into job_sources (job_id, feed_id, first_seen_at, last_seen_at) values (${job.id}, ${feedId}, now() - make_interval(days => ${firstDaysAgo}), now() - make_interval(hours => ${lastSeenHoursAgo}))`;
      };
      const lively = await feed("lively");
      for (let d = 0; d < 12; d++) await source(lively, d);
      const quiet = await feed("quiet");
      for (let d = 6; d < 18; d++) await source(quiet, d); // daily until 6 days ago
      const weekly = await feed("weekly");
      for (let d = 6; d < 60; d += 7) await source(weekly, d); // every 7 days, last 6 days ago: on time
      const empty = await feed("empty", { items: 0 });
      await source(empty, 1, 30); // nothing listed for 30 hours
      const failing = await feed("failing", { status: "error" });
      await source(failing, 40);
      const off = await feed("off", { active: false });
      await source(off, 40);
      const added = await feed("just-added", { createdDaysAgo: 1 });

      const stale = await feedsHealth.staleFeeds();
      expect(stale.map((s) => [s.name, s.problem.kind])).toEqual([["quiet", "quiet"], ["empty", "empty"]]);
      expect(stale[0].text).toBe("no new vacancy for 6 days (it usually brings something every day)");
      expect(stale[1].text).toBe("returned no items on its last imports (nothing listed for 30 hours)");
      expect([lively, weekly, failing, off, added].every((id) => !stale.some((s) => s.id === id))).toBe(true);
    });
  });

  describe("confirmation emails from the admin", () => {
    it("never claims an address that was emailed in the last 24 hours", async () => {
      await sql.unsafe("truncate subscribers restart identity cascade");
      const never = await subscriber({ status: "pending", confirmSent: null });
      await subscriber({ status: "pending", confirmSent: 2 }); // the old limit was one hour: this one would have been emailed again
      await subscriber({ status: "pending", confirmSent: 23 });
      const yesterday = await subscriber({ status: "pending", confirmSent: 25 });
      await subscriber({ status: "confirmed" });
      expect(await confirmations.confirmationsWaiting()).toEqual({ due: 2, recent: 2 });
      const first = await confirmations.claimPendingConfirmations();
      expect(first.map((p) => p.id).sort()).toEqual([never, yesterday].sort());
      // A second click straight after: nobody.
      expect(await confirmations.claimPendingConfirmations()).toEqual([]);
      expect(await confirmations.confirmationsWaiting()).toEqual({ due: 0, recent: 4 });
      // An email that wasn't sent gives the address back.
      await confirmations.releaseConfirmation(never, first.find((p) => p.id === never)!.prev_sent_at);
      expect((await confirmations.claimPendingConfirmations()).map((p) => p.id)).toEqual([never]);
    });
  });

  describe("the subscriber list", () => {
    it("pages through everyone and filters by address status and plan", async () => {
      await sql.unsafe("truncate subscribers restart identity cascade");
      for (let i = 0; i < 5; i++) await subscriber({});
      await subscriber({ status: "pending" });
      await subscriber({ status: "unsubscribed" });
      await subscriber({ billing: "trialing", interval: "month", trialEnds: 5, sub: true });
      await subscriber({ billing: "active", interval: "quarter", trialEnds: -5, sub: true, email: "payer@example.org" });
      await subscriber({ billing: "active", gift: true });
      await subscriber({ billing: "past_due", interval: "month", sub: true });
      await subscriber({ billing: "paused", interval: "month", sub: true });
      await subscriber({ billing: "canceled", canceled: -1 });

      const all = await subscriberList.listSubscribers({ perPage: 5 });
      expect(all).toMatchObject({ total: 13, page: 1, pages: 3 });
      expect(all.rows).toHaveLength(5);
      const last = await subscriberList.listSubscribers({ perPage: 5, page: 3 });
      expect(last.rows).toHaveLength(3);
      // A page past the end shows the last page, not an empty one.
      expect((await subscriberList.listSubscribers({ perPage: 5, page: 99 })).page).toBe(3);
      // Newest first, no address on two pages.
      const seen = [all, await subscriberList.listSubscribers({ perPage: 5, page: 2 }), last].flatMap((p) => p.rows.map((r) => r.id));
      expect(new Set(seen).size).toBe(13);
      expect(seen).toEqual([...seen].sort((a, b) => b - a));

      const count = async (o: Parameters<typeof subscriberList.listSubscribers>[0]) => (await subscriberList.listSubscribers(o)).total;
      expect(await count({ status: "pending" })).toBe(1);
      expect(await count({ status: "unsubscribed" })).toBe(1);
      expect(await count({ plan: "free" })).toBe(7);
      expect(await count({ plan: "trial" })).toBe(1);
      expect(await count({ plan: "paying" })).toBe(1);
      expect(await count({ plan: "gift" })).toBe(1);
      expect(await count({ plan: "overdue" })).toBe(2);
      expect(await count({ plan: "canceled" })).toBe(1);
      expect(await count({ plan: "paying", q: "PAYER@" })).toBe(1);
      expect(await count({ plan: "trial", q: "payer@" })).toBe(0);
      expect(await count({ q: "100%_" })).toBe(0); // wildcards in what is typed are plain characters
      const [payer] = (await subscriberList.listSubscribers({ q: "payer@" })).rows;
      expect(payer).toMatchObject({ email: "payer@example.org", billing_status: "active", plan_interval: "quarter", has_sub: true, searches: [], email_problem: null });
    });

    it("shows and filters addresses with an email problem, and counts those on a plan", async () => {
      expect(await subscriberList.planEmailProblems()).toBe(0);
      // A free subscriber whose address bounced (the webhook also unsubscribes it), and a payer who reported spam.
      await sql`update subscribers set email_problem = 'bounced', email_problem_at = now() - interval '2 days', status = 'unsubscribed'
                where id = (select min(id) from subscribers where billing_status = 'none' and status = 'confirmed')`;
      await sql`update subscribers set email_problem = 'complained', email_problem_at = now() - interval '1 day', status = 'unsubscribed' where email = 'payer@example.org'`;
      const found = await subscriberList.listSubscribers({ status: "problem" });
      expect(found.total).toBe(2);
      expect(found.rows.map((r) => [r.email_problem, r.email_problem_at instanceof Date])).toEqual([["complained", true], ["bounced", true]]);
      expect((await subscriberList.listSubscribers({ status: "problem", plan: "paying" })).rows.map((r) => r.email)).toEqual(["payer@example.org"]);
      // Only the one on a plan is an alert on the overview.
      expect(await subscriberList.planEmailProblems()).toBe(1);
      expect(subscriberList.isSubscriberStatus("problem")).toBe(true);
      expect(subscriberList.EMAIL_PROBLEM_WORDS).toMatchObject({ bounced: "Bounced", complained: "Reported as spam" });
    });
  });

  describe("this month's AI spend", () => {
    it("reads the Claude total and the free CV checks' share, and throws instead of answering with zeros", async () => {
      await sql.unsafe("truncate ai_spend; delete from settings where key = 'deepseek_balance'");
      expect(await aiSpend.aiSpendStrict()).toMatchObject({ claudeMonthUsd: 0, claudeCalls: 0, freeChecksUsd: null, deepseek: null });
      await sql`insert into ai_spend (month, provider, usd, calls) values (date_trunc('month', now())::date, 'claude', 4.5, 30), (date_trunc('month', now())::date, 'claude_free', 1.25, 9)`;
      expect(await aiSpend.aiSpendStrict()).toMatchObject({ claudeMonthUsd: 4.5, claudeCalls: 30, freeChecksUsd: 1.25 });
      const checks = await import("@/app/admin/checks");
      const failures: { what: string; error: string }[] = [];
      try {
        await sql.unsafe("alter table ai_spend rename to ai_spend_hidden");
        await expect(aiSpend.aiSpendStrict()).rejects.toThrow(/ai_spend/);
        const got = await checks.attempt(failures, "this month's AI spend", () => aiSpend.aiSpendStrict(), aiSpend.NO_AI_SPEND());
        expect(got.claudeMonthUsd).toBe(0);
      } finally {
        await sql.unsafe("alter table if exists ai_spend_hidden rename to ai_spend; truncate ai_spend");
      }
      // The overview then says "Couldn't check", never "nothing needs attention".
      expect(failures.map((f) => f.what)).toEqual(["this month's AI spend"]);
      expect(checks.attentionState({ warnings: 0, errors: 0, flags: 0 }, failures)).toBe("unchecked");
    });
  });

  describe("unread feedback", () => {
    it("counts messages that arrived since the feedback page was last opened", async () => {
      await sql`insert into feedback (kind, message, created_at) values ('feature', 'one', now() - interval '2 hours'), ('problem', 'two', now() - interval '1 hour')`;
      expect(await feedbackSeen.feedbackUnread()).toBe(2);
      expect(await feedbackSeen.markFeedbackSeen()).toBeNull(); // never opened before
      expect(await feedbackSeen.feedbackUnread()).toBe(0);
      // A cancel reason carries only the day (midnight, before the page was opened): still unread.
      await sql`insert into feedback (kind, message, page, created_at) values ('cancel', 'It costs too much', 'Paid plan', date_trunc('day', now()))`;
      expect(await feedbackSeen.feedbackUnread()).toBe(1);
      const before = await feedbackSeen.markFeedbackSeen();
      expect(typeof before).toBe("number");
      expect(await feedbackSeen.feedbackUnread()).toBe(0);
      // Other test files run every migration again, and an older one re-adds the kind check without 'cancel'.
      await sql`delete from feedback where kind = 'cancel'`;
    });
  });
});
