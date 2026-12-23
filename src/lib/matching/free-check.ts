/**
 * No longer offered (23 December 2026): AI is part of Premium only, and its free trial is the way to try it. What is
 * below finishes the checks asked for before, and shows their results until the CV is deleted (30 days).
 *
 * The free CV check: one for each confirmed subscriber without a plan. They add their CV on the
 * account page (agreeing to AI matching, as Premium members do), and the scheduled matching job
 * (run.ts) compares it with the open vacancies for their saved searches (at most FREE_CHECK.screenMax),
 * reviews the best FREE_CHECK.reviews requirement by requirement, and emails them when it's ready.
 * The result is on /account/matches. Premium does this for every open vacancy, every day.
 *
 * Kept small on purpose: one per subscriber, at most FREE_CHECK.perDay new ones a day, and all of
 * them together at most FREE_CHECK.budgetShare of the month's AI budget, so free checks can never
 * use up what paying members' matching needs. The CV is deleted 30 days after it was added
 * (purgeStaleSubscribers in src/lib/subscribers.ts) unless a plan starts.
 */
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { aiMonthlyBudget, aiStatus, freeCheckMonthUsd } from "@/lib/ai-credit";
import { sql, transaction } from "@/lib/db";
import { filtersFromQuery, searchJobIds } from "@/lib/jobs";

export const FREE_CHECK = {
  /** Whether new checks are offered. */
  enabled: false,
  /**
   * Vacancies compared at most: the matches of the saved searches, newest first. A check costs about
   * US$0.10–0.20 (about 17 screening calls for 200 vacancies, and 3 reviews), so a quarter of a $20 budget
   * pays for about 30 a month.
   */
  screenMax: 200,
  /** With a narrow search (or none), the newest open vacancies fill the check up to this many. */
  fillTo: 100,
  /** Vacancies reviewed requirement by requirement, and shown. */
  reviews: 3,
  /** New free checks a day, all subscribers together: spreads the month's share over the month. */
  perDay: 3,
  /** The part of the month's AI budget free checks may use. */
  budgetShare: 0.25,
  /** A check that couldn't finish in this many days finishes with what it has (or is given back when it has nothing). */
  giveUpDays: 3,
};

/** A check still running after this long is "taking longer than usual" on the page. */
export const FREE_CHECK_SLOW_HOURS = 4;

/** `slow`: asked for more than FREE_CHECK_SLOW_HOURS ago and not done yet. */
export type FreeCheckState = { usedAt: Date | null; doneAt: Date | null; count: number | null; slow: boolean };

/** Whether the subscriber has a saved search with something in it (not only "every new vacancy"). */
export async function hasNamedSearch(subscriberId: number): Promise<boolean> {
  const rows = await sql`select 1 from saved_searches where subscriber_id = ${subscriberId} and search <> '' limit 1`;
  return rows.length > 0;
}

/** The free check of someone without a plan, to show on their account: null when they have none and none is offered. */
export async function shownFreeCheck(a: { id: number; status: string; billing_status: string }): Promise<FreeCheckState | null> {
  // Only a confirmed address that never had a plan: an ex-member is offered Premium again.
  if (a.billing_status !== "none" || a.status !== "confirmed") return null;
  const state = await freeCheckState(a.id).catch(() => null);
  return state && (FREE_CHECK.enabled || state.usedAt) ? state : null;
}

export async function freeCheckState(subscriberId: number): Promise<FreeCheckState> {
  const [r] = await sql<{ used_at: Date | null; done_at: Date | null; count: number | null; slow: boolean }[]>`
    select free_cv_check_at as used_at, free_cv_check_done_at as done_at, free_cv_check_count as count,
           coalesce(free_cv_check_done_at is null and free_cv_check_at < now() - make_interval(hours => ${FREE_CHECK_SLOW_HOURS}), false) as slow
    from subscribers where id = ${subscriberId}`;
  return { usedAt: r?.used_at ?? null, doneAt: r?.done_at ?? null, count: r?.count ?? null, slow: Boolean(r?.slow) };
}

/** The date free checks open again when this month's share is used up ("1 January"). */
export function freeCheckReopens(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
}

/** Whether this month's budget still has room for a free check (the whole budget, and the free checks' share of it). */
export async function freeCheckBudgetOpen(): Promise<boolean> {
  const budget = aiMonthlyBudget();
  const [total, free] = await Promise.all([aiStatus().then((s) => s.claudeMonthUsd), freeCheckMonthUsd()]);
  return total < budget && free < budget * FREE_CHECK.budgetShare;
}

/**
 * Takes the subscriber's one free check. "claimed": it is theirs now (or already was and hasn't run yet);
 * "used": they had it; "full-month": this month's free checks are used up; "full-day": today's are
 * (nothing is taken either way).
 */
export async function claimFreeCheck(subscriberId: number): Promise<"claimed" | "used" | "full-day" | "full-month"> {
  const state = await freeCheckState(subscriberId);
  if (state.doneAt) return "used";
  if (state.usedAt) return "claimed";
  if (!(await freeCheckBudgetOpen())) return "full-month";
  // Under a lock, so uploads at the same moment can't all pass the day's limit together.
  const claimed = await transaction(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('free-cv-check'))`;
    // Only an address without any plan ('none'): an ex-member's CV is matched as a member's, not as a free check.
    return await tx`
      update subscribers set free_cv_check_at = now()
      where id = ${subscriberId} and free_cv_check_at is null and status = 'confirmed' and billing_status = 'none'
        and (select count(*) from subscribers where free_cv_check_at > now() - interval '1 day') < ${FREE_CHECK.perDay}
      returning id`;
  });
  if (claimed.length) return "claimed";
  return (await freeCheckState(subscriberId)).usedAt ? "claimed" : "full-day";
}

/**
 * The vacancies a free check compares the CV with: the open matches of each saved search, newest
 * first, shared out between the searches; then, when that is fewer than FREE_CHECK.fillTo (a narrow
 * search, or none), the newest open vacancies.
 */
export async function freeCheckJobIds(subscriberId: number): Promise<number[]> {
  const searches = await sql<{ search: string }[]>`select search from saved_searches where subscriber_id = ${subscriberId} order by created_at, id limit 10`;
  const ids = new Set<number>();
  const named = searches.filter((s) => s.search);
  const each = named.length ? Math.ceil(FREE_CHECK.screenMax / named.length) : 0;
  for (const s of named) {
    for (const id of await searchJobIds({ ...filtersFromQuery(s.search), page: undefined, posted: undefined, sort: undefined }, each)) {
      if (ids.size < FREE_CHECK.screenMax) ids.add(id);
    }
  }
  if (ids.size < FREE_CHECK.fillTo) {
    for (const id of await searchJobIds({}, FREE_CHECK.fillTo)) if (ids.size < FREE_CHECK.fillTo) ids.add(id);
  }
  return [...ids];
}
