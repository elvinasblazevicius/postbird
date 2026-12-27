import { isLiveStatus } from "@/lib/billing/statuses";

/** Saved searches a Premium member can keep (and the database's cap for everyone, migration 041). Safe in client components. */
export const MAX_SAVED_SEARCHES = 50;
/** Saved searches the free plan follows. */
export const FREE_SAVED_SEARCHES = 1;

/**
 * How many saved searches this account follows. Any more it has (its Premium plan ended) are paused: kept, but not
 * emailed. `early_member`: signed up before 27 December 2026, when the free plan had 50 (migration 073).
 */
export function searchLimit(a: { billing_status: string; early_member?: boolean | null }): number {
  return isLiveStatus(a.billing_status) || a.early_member ? MAX_SAVED_SEARCHES : FREE_SAVED_SEARCHES;
}
