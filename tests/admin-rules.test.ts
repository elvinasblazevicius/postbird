/**
 * Admin panel rules that need no database: the quiet-feed rule, the "couldn't check" warning, the
 * recurring-revenue sum, search filters in plain words, and source rules (no prefetching, tick boxes
 * on the buttons that can't be undone).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { attempt, attentionState, failureReason, type CheckFailure } from "@/app/admin/checks";
import { EMPTY_HOURS, feedProblem, feedProblemText, QUIET_CAP_DAYS, QUIET_DEFAULT_DAYS, QUIET_FLOOR_DAYS, quietDaysAllowed, type FeedHistory } from "@/app/admin/feeds-health";
import { describeSearchFilters, money, monthlyRevenue, share } from "@/app/admin/insights";
import { triggerWords, weekWords } from "@/app/admin/words";
import { isoWeekKey } from "@/lib/digest";
import { readOpenOpsEvents } from "@/lib/ops-events";

const NOW = new Date("2026-12-13T12:00:00Z");
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * 86_400_000 - hours * 3_600_000);
const day = (daysAgo: number) => ago(daysAgo).toISOString().slice(0, 10);
const feed = (over: Partial<FeedHistory> = {}): FeedHistory => ({
  id: 1, name: "UN jobs", createdAt: ago(200), lastSyncedAt: ago(0, 1), lastStatus: "ok", lastItemCount: 40,
  lastItemAt: ago(0, 1), lastNewAt: ago(0, 5), newDays: [], ...over,
});

describe("Admin → feeds that have gone quiet", () => {
  it("allows twice the feed's usual wait between days with something new, never under the floor or over the cap", () => {
    // Something new every day: the floor.
    expect(quietDaysAllowed(Array.from({ length: 30 }, (_, i) => day(i)))).toEqual({ allowed: QUIET_FLOOR_DAYS, usualGap: 1 });
    // Weekly: two weeks.
    expect(quietDaysAllowed(Array.from({ length: 10 }, (_, i) => day(i * 7)))).toEqual({ allowed: 14, usualGap: 7 });
    // One long outage among daily days doesn't stretch it (the 90th percentile, not the longest wait).
    expect(quietDaysAllowed([...Array.from({ length: 20 }, (_, i) => day(i)), day(80)]).allowed).toBe(QUIET_FLOOR_DAYS);
    // A feed that brings something every two months: capped.
    expect(quietDaysAllowed([day(0), day(60), day(120), day(179)]).allowed).toBe(QUIET_CAP_DAYS);
    // Too little history to know its rhythm.
    expect(quietDaysAllowed([day(3), day(9)])).toEqual({ allowed: QUIET_DEFAULT_DAYS, usualGap: null });
  });

  it("warns when a daily feed has brought nothing new for longer than that, and not before", () => {
    const daily = Array.from({ length: 30 }, (_, i) => day(i + 4));
    expect(feedProblem(feed({ newDays: daily, lastNewAt: ago(2) }), NOW)).toBeNull();
    const p = feedProblem(feed({ newDays: daily, lastNewAt: ago(4) }), NOW);
    expect(p).toMatchObject({ kind: "quiet", days: 4, allowed: QUIET_FLOOR_DAYS });
    expect(feedProblemText(p!)).toBe("no new vacancy for 4 days (it usually brings something every day)");
    // The same four quiet days are normal for a weekly feed.
    expect(feedProblem(feed({ newDays: Array.from({ length: 10 }, (_, i) => day(4 + i * 7)), lastNewAt: ago(4) }), NOW)).toBeNull();
  });

  it("warns when a feed reads fine but has been empty on its recent imports", () => {
    const empty = feed({ lastItemCount: 0, lastItemAt: ago(0, EMPTY_HOURS + 2), lastNewAt: ago(1) });
    expect(feedProblem(empty, NOW)).toMatchObject({ kind: "empty", hours: EMPTY_HOURS + 2 });
    expect(feedProblemText(feedProblem(empty, NOW)!)).toContain("returned no items on its last imports");
    // Empty on one run only (it listed items 2 hours ago): not yet.
    expect(feedProblem(feed({ lastItemCount: 0, lastItemAt: ago(0, 2), lastNewAt: ago(1) }), NOW)).toBeNull();
    // A feed that never listed anything, added long ago.
    expect(feedProblem(feed({ lastItemCount: 0, lastItemAt: null, lastNewAt: null, createdAt: ago(20) }), NOW)).toMatchObject({ kind: "empty" });
  });

  it("says so when a feed has never brought a vacancy, and leaves failed or unread feeds to their own warning", () => {
    const never = feedProblem(feed({ lastNewAt: null, lastItemAt: null, createdAt: ago(QUIET_DEFAULT_DAYS + 1) }), NOW);
    expect(never).toMatchObject({ kind: "quiet", since: null });
    expect(feedProblemText(never!)).toMatch(/^no vacancy yet, 15 days after it was added$/);
    expect(feedProblem(feed({ lastNewAt: null, lastItemAt: null, createdAt: ago(2) }), NOW)).toBeNull();
    expect(feedProblem(feed({ lastStatus: "error", lastNewAt: ago(90) }), NOW)).toBeNull();
    expect(feedProblem(feed({ lastSyncedAt: null, lastStatus: null, lastNewAt: null }), NOW)).toBeNull();
  });
});

describe("Admin → a check that fails is never an all-clear", () => {
  it("records the failed check and returns the fallback", async () => {
    const failures: CheckFailure[] = [];
    const ok = await attempt(failures, "billing flags", async () => [1, 2], [] as number[]);
    const failed = await attempt(failures, "errors recorded by the scheduled jobs", async () => { throw new Error("relation \"ops_events\" does not exist"); }, [] as number[]);
    expect(ok).toEqual([1, 2]);
    expect(failed).toEqual([]);
    expect(failures).toEqual([{ what: "errors recorded by the scheduled jobs", error: "relation \"ops_events\" does not exist" }]);
  });

  it("shows the green all-clear only when every check ran and found nothing", () => {
    const none = { warnings: 0, errors: 0, flags: 0 };
    expect(attentionState(none, [])).toBe("clear");
    expect(attentionState(none, [{ what: "billing flags", error: "timeout" }])).toBe("unchecked");
    expect(attentionState({ ...none, warnings: 1 }, [])).toBe("attention");
    expect(attentionState({ ...none, errors: 1 }, [{ what: "x", error: "y" }])).toBe("attention");
  });

  it("keeps the reason short and without addresses", () => {
    expect(failureReason(new Error("duplicate key for  someone@example.org\n in table"))).toBe("duplicate key for [address] in table");
    expect(failureReason(new Error("x".repeat(500)))).toHaveLength(140);
    expect(failureReason(undefined)).toBe("unknown error");
  });

  it("reading the open errors throws when the database fails (it used to answer with an empty list)", async () => {
    const broken = (() => Promise.reject(new Error("connection refused"))) as never;
    await expect(readOpenOpsEvents(20, broken)).rejects.toThrow("connection refused");
    const failures: CheckFailure[] = [];
    expect(await attempt(failures, "errors", () => readOpenOpsEvents(20, broken), [])).toEqual([]);
    expect(attentionState({ warnings: 0, errors: 0, flags: 0 }, failures)).toBe("unchecked");
  });
});

describe("Admin → figures", () => {
  it("adds up monthly recurring revenue: monthly plans at their price, 3-month plans at a third, in US dollars", () => {
    const r = monthlyRevenue({ payingMonth: 2, payingQuarter: 3, trialingMonth: 1, trialingQuarter: 0 });
    expect(r).toEqual({ mrr: 39.97, ifTrialsConvert: 9.99, currency: "USD" }); // 2 × 9.99 + 3 × 19.99 / 3
    expect(money(r.mrr, r.currency)).toBe("US$39.97");
    expect(money(12.5, "EUR")).toBe("12.50 EUR");
    expect(monthlyRevenue({ payingMonth: 0, payingQuarter: 0, trialingMonth: 0, trialingQuarter: 0 }).mrr).toBe(0);
  });

  it("gives a step's share, or a dash when there is nothing to divide by", () => {
    expect(share(1, 8)).toBe("12.5%");
    expect(share(3, 0)).toBe("—");
  });

  it("puts a search's filters in plain words", () => {
    expect(describeSearchFilters({ org: "unicef,who", country: "kenya", grade: "P-3", remote: true, results: 0, hideintern: false }, new Map([["unicef", "UNICEF"]])))
      .toEqual(["Organization: UNICEF, who", "Country: Kenya", "Grade: P-3", "Remote only"]);
    // A country given by its code, and the filters that hold several values.
    expect(describeSearchFilters({ country: "KE,UG", lang: "French,Spanish", xorg: "who" })).toEqual(["Not at: who", "Country: Kenya, Uganda", "Language: French, Spanish"]);
    expect(describeSearchFilters({ xwhere: "kenya,region-africa", xorg: "who" })).toEqual(["Not at: who", "Not in: Kenya, Africa"]);
    expect(describeSearchFilters(null)).toEqual([]);
  });

  it("says a weekly email's week and an import's start in the owner's words", () => {
    expect(weekWords("2026-W50")).toBe("week of 7 Dec");
    expect(weekWords("2026-W01")).toBe("week of 29 Dec 2025");
    expect(weekWords(isoWeekKey(new Date("2026-12-09T10:00:00Z")))).toBe("week of 7 Dec");
    expect(weekWords("something else")).toBe("something else");
    expect([triggerWords("cli"), triggerWords("cron"), triggerWords("manual")]).toEqual(["automatic", "automatic", "started by you"]);
  });
});

describe("Admin → source rules", () => {
  const dir = path.join(process.cwd(), "src/app/admin");
  const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(path.join(d, f)).isDirectory() ? files(path.join(d, f)) : [path.join(d, f)]));
  const read = (rel: string) => readFileSync(path.join(dir, rel), "utf8");

  it("never prefetches: every admin link goes through `A`, which switches prefetching off", () => {
    for (const f of files(dir).filter((x) => /\.tsx?$/.test(x) && !x.endsWith(`${path.sep}ui.tsx`))) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/from "next\/link"|<Link[\s>]/);
    }
    expect(read("ui.tsx")).toMatch(/<Link \{\.\.\.props\} prefetch=\{false\} \/>/);
    // The only <Link in ui.tsx is inside `A`.
    expect(read("ui.tsx").match(/<Link[\s>]/g)).toHaveLength(1);
  });

  it("switches the public header and footer off in the admin", () => {
    const css = read("layout.tsx");
    expect(css).toContain("body:has([data-admin]) > header");
    expect(css).toContain("body:has([data-admin]) > footer");
    expect(css).toMatch(/<div data-admin/);
  });

  it("has a tick box on each button that removes something or sends email, and the action checks it", () => {
    const actions = read("actions.ts");
    const body = (name: string) => actions.slice(actions.indexOf(`export async function ${name}(`)).split("\nexport ")[0];
    for (const name of ["deleteFeedAction", "syncNowAction", "resendConfirmationsAction", "sendDigestNowAction", "setJobStatusAction"]) {
      expect(body(name), name).toMatch(/ticked\(form\)/);
    }
    // The forms: a ConfirmTick inside each.
    const form = (src: string, action: string) => src.slice(src.indexOf(`<form action={${action}}`)).split("</form>")[0];
    expect(form(read("feeds/page.tsx"), "deleteFeedAction")).toContain("<ConfirmTick");
    expect(form(read("jobs/page.tsx"), "setJobStatusAction")).toContain("<ConfirmTick");
    expect(form(read("subscribers/page.tsx"), "resendConfirmationsAction")).toContain("<ConfirmTick");
    expect(form(read("subscribers/page.tsx"), "sendDigestNowAction")).toContain("<ConfirmTick");
    expect(form(read("ui.tsx"), "syncNowAction")).toContain("<ConfirmTick");
    expect(read("ui.tsx")).toMatch(/name="confirm" required/);
    // "Import now" appears only as the shared form.
    for (const f of ["page.tsx", "feeds/page.tsx", "imports/page.tsx"]) expect(read(f), f).not.toContain("syncNowAction");
  });

  it("shows status messages as written (no hyphens swapped for spaces) and uses one definition of an ad visit", () => {
    expect(read("subscribers/page.tsx")).not.toMatch(/replace\(\/-\/g/);
    // Messages are whole sentences now; "email-not-configured" is the one key the page still translates.
    expect(read("actions.ts")).not.toMatch(/msg=(?!email-not-configured")[a-z']+-[a-z']+-[a-z'-]+/);
    const page = read("page.tsx");
    expect(page).not.toMatch(/FROM_AD|PAID_TAG|facebook\|instagram/);
    expect(read("insights.ts").match(/facebook\|instagram/g)).toHaveLength(1);
  });

  it("answers a mistyped admin address with the admin's own page, and uses the owner's words", () => {
    expect(read("[...missing]/page.tsx")).toMatch(/requireAdmin\(\);\s+notFound\(\);/);
    expect(read("not-found.tsx")).toContain("Back to the overview");
    const shown = ["page.tsx", "ui.tsx", "feeds/page.tsx", "imports/page.tsx", "jobs/page.tsx", "subscribers/page.tsx"].map(read).join("\n");
    for (const old of ["Sync now", "Start an import<", "Hide it for good", "Billing flags", "Stripe webhook", "Churn, last", "Monthly recurring revenue", ">Trial to paid", "filtered searches", "active in the database", "migration 051"]) {
      expect(shown, old).not.toContain(old);
    }
    // The paid-plan figures say what they divide by and since when (no figure from rows that are deleted later).
    expect(read("insights.ts")).not.toMatch(/ENDED_PAID|HAS_PAID/);
  });

  it("keeps wide tables from widening the page on a phone, and taps at least 44px high", () => {
    const ui = read("ui.tsx");
    expect(ui).toMatch(/min-w-0 overflow-x-auto/); // Table
    expect(ui).toMatch(/tap = "max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"/);
    expect(ui).toMatch(/max-sm:h-6 max-sm:w-6/); // the tick box
    const searches = read("page.tsx").split('<Fold title="Searches"')[1].split("</Fold>")[0];
    expect(searches.match(/className="(grid )?min-w-0/g)!.length).toBeGreaterThanOrEqual(5);
  });
});
