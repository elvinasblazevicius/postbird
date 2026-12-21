/**
 * The account area's small rules: when the next email can come (account page), where CV matching stands (ready,
 * running, taking longer than usual), the order of saved jobs (closing soonest first, undated last), and a plan's end.
 */
import { describe, expect, it } from "vitest";
import { nextEmailLine } from "@/lib/next-email";
import { matchProgress, matchAskedAt, MATCH_SLOW_HOURS } from "@/lib/matching/progress";
import { sortSaved } from "@/lib/saved-sort";
import { planEndDate } from "@/lib/delete-account";

const at = (iso: string) => new Date(iso);

describe("next email line", () => {
  it("daily: sent this morning, so tomorrow around 06:30 UTC, only if there's something new", () => {
    expect(nextEmailLine({ kind: "daily", lastSentAt: at("2026-12-22T06:31:00Z"), now: at("2026-12-22T15:00:00Z") }))
      .toBe("Next email: tomorrow around 06:30 UTC, only if there's something new.");
  });
  it("daily: due and before the first run, or between the later runs, or after them", () => {
    const last = at("2026-12-21T06:31:00Z");
    expect(nextEmailLine({ kind: "daily", lastSentAt: last, now: at("2026-12-22T03:00:00Z") })).toContain("today around 06:30 UTC");
    expect(nextEmailLine({ kind: "daily", lastSentAt: last, now: at("2026-12-22T08:00:00Z") })).toContain("today by about 13:00 UTC");
    expect(nextEmailLine({ kind: "daily", lastSentAt: last, now: at("2026-12-22T14:00:00Z") })).toContain("tomorrow around 06:30 UTC");
    expect(nextEmailLine({ kind: "daily", lastSentAt: null, now: at("2026-12-22T14:00:00Z") })).toContain("tomorrow around 06:30 UTC");
  });
  it("daily: a run that went past midnight still counts for the day it was meant for", () => {
    // Sent at 02:00 on the 22nd belongs to the alert day of the 21st: the next one is the morning of the 22nd.
    expect(nextEmailLine({ kind: "daily", lastSentAt: at("2026-12-22T02:00:00Z"), now: at("2026-12-22T03:00:00Z") })).toContain("today around 06:30 UTC");
  });
  it("weekly paid alerts: seven alert days after the last, with the day named", () => {
    // Last sent Tuesday 22 Dec: next on Tuesday 29 Dec.
    expect(nextEmailLine({ kind: "weekly", lastSentAt: at("2026-12-22T06:31:00Z"), now: at("2026-12-23T10:00:00Z") }))
      .toBe("Next email: Tuesday, 29 Dec around 06:30 UTC, only if there's something new.");
    expect(nextEmailLine({ kind: "weekly", lastSentAt: at("2026-12-22T06:31:00Z"), now: at("2026-12-28T10:00:00Z") })).toContain("tomorrow around 06:30 UTC");
  });
  it("free weekly email: Mondays", () => {
    // Tuesday 22 Dec 2026 → Monday 28 Dec.
    expect(nextEmailLine({ kind: "free-weekly", lastSentAt: at("2026-12-21T06:40:00Z"), now: at("2026-12-22T10:00:00Z") })).toContain("Monday, 28 Dec around 06:30 UTC");
    // Sunday: tomorrow.
    expect(nextEmailLine({ kind: "free-weekly", lastSentAt: at("2026-12-21T06:40:00Z"), now: at("2026-12-27T10:00:00Z") })).toContain("tomorrow around 06:30 UTC");
    // Monday before the run, not sent yet this week: today.
    expect(nextEmailLine({ kind: "free-weekly", lastSentAt: at("2026-12-21T06:40:00Z"), now: at("2026-12-28T05:00:00Z") })).toContain("today around 06:30 UTC");
    // Monday, already sent: next Monday.
    expect(nextEmailLine({ kind: "free-weekly", lastSentAt: at("2026-12-28T06:40:00Z"), now: at("2026-12-28T09:00:00Z") })).toContain("Monday, 4 Jan around 06:30 UTC");
    // Monday evening, nothing went out (nothing new): next Monday, not "tomorrow".
    expect(nextEmailLine({ kind: "free-weekly", lastSentAt: at("2026-12-21T06:40:00Z"), now: at("2026-12-28T20:00:00Z") })).toContain("Monday, 4 Jan around 06:30 UTC");
  });
});

describe("CV matching progress", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000);
  it("ready once matched after the CV was saved", () => {
    expect(matchProgress({ updated_at: hoursAgo(5), matched_at: hoursAgo(4), ai_consent_at: hoursAgo(5) }, { now })).toBe("ready");
  });
  it("running after a replaced CV, then taking longer than usual", () => {
    expect(matchProgress({ updated_at: hoursAgo(1), matched_at: hoursAgo(30), ai_consent_at: hoursAgo(40) }, { now })).toBe("running");
    expect(matchProgress({ updated_at: hoursAgo(MATCH_SLOW_HOURS + 1), matched_at: hoursAgo(30), ai_consent_at: hoursAgo(40) }, { now })).toBe("slow");
  });
  it("taking longer than usual at once when the AI budget is used up", () => {
    expect(matchProgress({ updated_at: hoursAgo(0.1), matched_at: null, ai_consent_at: hoursAgo(0.1) }, { now, budgetUsedUp: true })).toBe("slow");
  });
  it("counts from the latest ask: AI turned on, or where matches come from changed", () => {
    const cv = { updated_at: hoursAgo(48), matched_at: null, ai_consent_at: hoursAgo(48), match_asked_at: hoursAgo(1) };
    expect(matchAskedAt(cv).getTime()).toBe(hoursAgo(1).getTime());
    expect(matchProgress(cv, { now })).toBe("running");
  });
});

describe("saved jobs order", () => {
  const jobs = [
    { id: 1, deadline: null },
    { id: 2, deadline: "2027-01-10" },
    { id: 3, deadline: "2026-12-30" },
    { id: 4, deadline: null },
  ];
  it("closing soonest first, undated last (in the order they were saved)", () => {
    expect(sortSaved(jobs, [4, 3, 2, 1], "closing").map((j) => j.id)).toEqual([3, 2, 4, 1]);
  });
  it("or as saved, newest first", () => {
    expect(sortSaved(jobs, [4, 3, 2, 1], "saved").map((j) => j.id)).toEqual([4, 3, 2, 1]);
  });
});

describe("a running plan's end", () => {
  it("its scheduled end, else the trial's or the period's", () => {
    expect(planEndDate({ billing_status: "active", cancel_at: "2027-01-05T00:00:00Z", trial_ends_at: null, current_period_end: "2027-01-20T00:00:00Z" })?.toISOString()).toBe("2027-01-05T00:00:00.000Z");
    expect(planEndDate({ billing_status: "trialing", cancel_at: null, trial_ends_at: "2027-01-02T00:00:00Z", current_period_end: "2027-01-20T00:00:00Z" })?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(planEndDate({ billing_status: "active", cancel_at: null, trial_ends_at: null, current_period_end: "2027-01-20T00:00:00Z" })?.toISOString()).toBe("2027-01-20T00:00:00.000Z");
  });
});
