/**
 * Where matching a member's CV stands, for the account page and /account/matches: ready, running, or taking longer
 * than usual. A CV is matched again after it is replaced, after AI matching is turned on, and after the member
 * chooses where matches come from; matching runs every few hours (scripts/match.ts) and normally finishes within
 * about two hours. It can take longer when a run's time ran out, or this month's AI budget stopped it (run.ts).
 */
import { aiMonthlyBudget, aiStatus } from "@/lib/ai-credit";

/** After this many hours without a finished match, the member is told it is taking longer than usual. */
export const MATCH_SLOW_HOURS = 4;

export type MatchCvState = { updated_at: Date | string; matched_at: Date | string | null; ai_consent_at: Date | string | null; match_asked_at?: Date | string | null };

const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : 0);

/** When matching was last asked for: the CV saved, AI matching turned on, or where matches come from changed. */
export function matchAskedAt(cv: MatchCvState): Date {
  return new Date(Math.max(ms(cv.updated_at), ms(cv.ai_consent_at), ms(cv.match_asked_at)));
}

/** The CV's matches are up to date with it (finished after the CV was last saved, and not reset since). */
export function matchesReady(cv: MatchCvState): boolean {
  return Boolean(cv.ai_consent_at && cv.matched_at && ms(cv.matched_at) >= ms(cv.updated_at));
}

/** Pure, so it is unit-tested: "ready", "running", or "slow" (hours past asking, or the AI budget used up). */
export function matchProgress(cv: MatchCvState, opts: { now?: number; budgetUsedUp?: boolean } = {}): "ready" | "running" | "slow" {
  if (matchesReady(cv)) return "ready";
  const now = opts.now ?? Date.now();
  if (opts.budgetUsedUp || now - matchAskedAt(cv).getTime() > MATCH_SLOW_HOURS * 3_600_000) return "slow";
  return "running";
}

/** This month's AI budget is used up, so matching has stopped until it is raised or the month turns. False when unknown. */
export async function aiBudgetUsedUp(): Promise<boolean> {
  try {
    return (await aiStatus()).claudeMonthUsd >= aiMonthlyBudget();
  } catch {
    return false;
  }
}

/** The account page's and /account/matches' words while matching hasn't finished. */
export const MATCH_RUNNING = "Your CV is being matched against the open vacancies. The list is ready within about two hours.";
export const MATCH_SLOW = "Matching your CV is taking longer than usual. Your matches will show here as soon as it's done; you don't need to do anything.";
