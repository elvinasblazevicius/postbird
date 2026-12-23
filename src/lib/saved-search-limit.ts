import { isLiveStatus } from "@/lib/billing/statuses";

/** Saved searches a Premium member can keep (also a database trigger, migration 073). Safe in client components. */
export const MAX_SAVED_SEARCHES = 50;
/** Saved searches on the free plan. Members from before 23 December 2026 keep as many as they had (subscribers.free_search_limit). */
export const FREE_SAVED_SEARCHES = 1;

/** How many saved searches this account can keep. Any more it still has (its plan ended) are paused: kept, but not emailed. */
export function searchLimit(a: { billing_status: string; free_search_limit?: number | null }): number {
  return isLiveStatus(a.billing_status) ? MAX_SAVED_SEARCHES : a.free_search_limit ?? FREE_SAVED_SEARCHES;
}
