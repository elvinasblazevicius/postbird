/**
 * The admin panel's figures against a real database: the funnel, searches without results, the filters
 * used, email clicks by kind, saved searches, quiet feeds, the once-a-day confirmation emails, the
 * subscriber list's filters and the unread-feedback count.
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
    await sql.unsafe(`truncate subscribers, saved_searches, events, feeds, jobs, job_sources, organizations, feedback restart identity cascade;
      delete from settings where key = 'admin_feedback_seen_at'`);
  });
  afterAll(async () => { await sql?.end?.(); });

  describe("the funnel", () => {
    beforeAll(async () => {
      // 30-day window: 5 visits (one person on two days counts twice), 3 sign-ups, 2 confirmed, 2 trials, 1 plan ended.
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
      await event("subscription_canceled", 3);
      await event("premium_cta_click", 1);

      await subscriber({ status: "pending" });
      await subscriber({}); // free, confirmed
      await subscriber({ billing: "trialing", interval: "month", trialEnds: 9, sub: true });
      await subscriber({ billing: "trialing", interval: "quarter", trialEnds: 3, cancelAt: 3, sub: true }); // set to end
      await subscriber({ billing: "active", interval: "month", trialEnds: -10, sub: true }); // became paying 10 days ago
      await subscriber({ billing: "active", interval: "quarter", trialEnds: -60, sub: true }); // paying since before the period
      await subscriber({ billing: "active", gift: true }); // a free plan: never revenue
      await subscriber({ billing: "past_due", interval: "month", trialEnds: -2, sub: true }); // first payment failed
      await subscriber({ billing: "canceled", interval: "month", trialEnds: -20, canceled: -20, sub: true }); // ended with the trial
      await subscriber({ billing: "canceled", interval: "month", trialEnds: -50, canceled: -3, sub: true }); // ended after paying
    });

    it("counts each step for the period, and the standing figures separately", async () => {
      const f = await insights.funnelFigures(periods.periodOf("30").range);
      expect(f.period).toEqual({ visits: 5, signups: 3, confirmed: 2, trials: 2, paying: 1, canceled: 2, canceledPaid: 1, premiumClicks: 1 });
      expect(f.now).toEqual({
        subscribers: 9, pending: 1, trialing: 2, trialingMonth: 1, trialingQuarter: 1, paying: 2, payingMonth: 1, payingQuarter: 1,
        overdue: 1, gifted: 1, ending: 1,
      });
      // Finished trials: two paying, one overdue (unpaid), two ended; three of the five were paid for.
      expect(f.trialOutcome).toEqual({ finished: 5, paid: 3 });
      // One paid plan ended in the last 30 days, of three that were paying in that time.
      expect(f.churn30).toEqual({ lost: 1, base: 3 });
      expect(insights.monthlyRevenue(f.now)).toEqual({ mrr: 16.65, ifTrialsConvert: 16.65, currency: "USD" }); // 9.99 + 19.99 / 3
    });

    it("follows the chosen period", async () => {
      const week = await insights.funnelFigures(periods.periodOf("7").range);
      expect(week.period).toMatchObject({ visits: 5, signups: 3, trials: 2, paying: 0, canceledPaid: 1 });
      const all = await insights.funnelFigures(periods.periodOf("90").range);
      // Three plans had their first payment in the last 90 days: the two still paying and the one that ended after paying.
      expect(all.period).toMatchObject({ visits: 6, signups: 4, paying: 3, canceled: 2 });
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

  describe("searches and email clicks", () => {
    beforeAll(async () => {
      await sql`insert into organizations (slug, name) values ('unicef', 'UNICEF')`;
      const search = (daysAgo: number, props: Record<string, unknown>) => event("search", daysAgo, { visitor: "s", props });
      await search(1, { q: "Hydrologist", results: 0, match: "all" });
      await search(2, { q: "hydrologist ", results: 0, match: "any" });
      await search(2, { q: "nurse", org: "unicef", country: "kenya", grade: "P-3,P-4", results: 0 });
      await search(3, { q: "nurse", results: 12 });
      await search(3, { org: "unicef", region: "africa", results: 4 });
      // On the live site the visitor's own country code replaces the search's country filter: never read as a filter.
      await search(3, { q: "driver", country: "VN", results: 0 });
      await search(50, { q: "old", results: 0 });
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
        ["nurse", ["Organization: UNICEF", "Country: Kenya", "Grade: P-3, P-4"], 1],
        ["driver", [], 1],
      ]);
      expect(await insights.zeroResultSearches(periods.periodOf("today").range)).toEqual([]);
    });

    it("shows the top keywords with how often they found nothing, and the organization, country, region and grade filters used", async () => {
      const s = await insights.searchInsights(periods.periodOf("30").range);
      expect(s.keywords).toEqual([{ q: "hydrologist", n: 2, empty: 2 }, { q: "nurse", n: 2, empty: 1 }, { q: "driver", n: 1, empty: 1 }]);
      expect(s.filters.map((f) => `${f.label}: ${f.value} ×${f.n}`)).toEqual([
        "Organization: UNICEF ×2", "Country: Kenya ×1", "Grade: P-3 ×1", "Grade: P-4 ×1", "Region: Africa ×1",
      ]);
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
      expect(payer).toMatchObject({ email: "payer@example.org", billing_status: "active", plan_interval: "quarter", has_sub: true, searches: [] });
    });
  });

  describe("unread feedback", () => {
    it("counts messages that arrived since the feedback page was last opened", async () => {
      await sql`insert into feedback (kind, message, created_at) values ('feature', 'one', now() - interval '2 hours'), ('problem', 'two', now() - interval '1 hour')`;
      expect(await feedbackSeen.feedbackUnread()).toBe(2);
      expect(await feedbackSeen.markFeedbackSeen()).toBeNull(); // never opened before
      expect(await feedbackSeen.feedbackUnread()).toBe(0);
      await sql`insert into feedback (kind, message, created_at) values ('other', 'three', now() + interval '1 second')`;
      expect(await feedbackSeen.feedbackUnread()).toBe(1);
      const before = await feedbackSeen.markFeedbackSeen();
      expect(before).toBeInstanceOf(Date);
      expect(Date.now() - before!.getTime()).toBeLessThan(60_000);
    });
  });
});
