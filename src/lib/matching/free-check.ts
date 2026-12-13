/**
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
import { BILLING_LIVE } from "@/lib/billing/live";
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { aiMonthlyBudget, aiStatus, freeCheckMonthUsd } from "@/lib/ai-credit";
import { sql } from "@/lib/db";
import { filtersFromQuery, searchJobIds } from "@/lib/jobs";

export const FREE_CHECK = {
  /** Offered once Premium can be bought: the check is its taster. */
  enabled: BILLING_LIVE,
  /** Vacancies compared at most: the matches of the saved searches, newest first. */
  screenMax: 400,
  /** With a narrow search (or none), the newest open vacancies fill the check up to this many. */
  fillTo: 100,
  /** Vacancies reviewed requirement by requirement, and shown. */
  reviews: 3,
  /** New free checks a day, all subscribers together. */
  perDay: 20,
  /** The part of the month's AI budget free checks may use. */
  budgetShare: 0.25,
};

export type FreeCheckState = { usedAt: Date | null; doneAt: Date | null; count: number | null };

export async function freeCheckState(subscriberId: number): Promise<FreeCheckState> {
  const [r] = await sql<{ used_at: Date | null; done_at: Date | null; count: number | null }[]>`
    select free_cv_check_at as used_at, free_cv_check_done_at as done_at, free_cv_check_count as count from subscribers where id = ${subscriberId}`;
  return { usedAt: r?.used_at ?? null, doneAt: r?.done_at ?? null, count: r?.count ?? null };
}

/** Whether this month's budget still has room for a free check (the whole budget, and the free checks' share of it). */
export async function freeCheckBudgetOpen(): Promise<boolean> {
  const budget = aiMonthlyBudget();
  const [total, free] = await Promise.all([aiStatus().then((s) => s.claudeMonthUsd), freeCheckMonthUsd()]);
  return total < budget && free < budget * FREE_CHECK.budgetShare;
}

/**
 * Takes the subscriber's one free check. "claimed": it is theirs now (or already was and hasn't run yet);
 * "used": they had it; "full": today's or this month's free checks are used up (nothing is taken).
 */
export async function claimFreeCheck(subscriberId: number): Promise<"claimed" | "used" | "full"> {
  const state = await freeCheckState(subscriberId);
  if (state.doneAt) return "used";
  if (state.usedAt) return "claimed";
  if (!(await freeCheckBudgetOpen())) return "full";
  // In one statement, so two uploads at once can't both pass the day's limit check for the same subscriber.
  const claimed = await sql`
    update subscribers set free_cv_check_at = now()
    where id = ${subscriberId} and free_cv_check_at is null and status = 'confirmed' and billing_status <> all(${LIVE_STATUSES})
      and (select count(*) from subscribers where free_cv_check_at > now() - interval '1 day') < ${FREE_CHECK.perDay}
    returning id`;
  if (claimed.length) return "claimed";
  return (await freeCheckState(subscriberId)).usedAt ? "claimed" : "full";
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
