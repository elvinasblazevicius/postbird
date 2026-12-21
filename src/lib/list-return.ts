/**
 * "← Jobs" on a vacancy page leads back to the list the visitor opened it from (the jobs page with
 * their search, an organization's page, a landing page), not to a plain /jobs. A click on a vacancy
 * in a list keeps that list's address in the tab's sessionStorage (ListMemory, src/components/list-return.tsx);
 * the vacancy page's back link reads it. Without it (a vacancy opened from an email, a search engine
 * or another tab) the link goes to /jobs.
 */

export const LIST_RETURN_KEY = "pb-list-return";

/** What is kept: the list's path and query, and the vacancy page it was left for. */
export type ListReturn = { list: string; job: string };

/** A vacancy page's path: /jobs/<slug>-<id>. */
export const isJobPage = (path: string) => /^\/jobs\/[^/]+-\d+$/.test(path);

/**
 * The list to remember when a link from `from` to `to` (same site) is followed: `from`'s path and
 * query when `to` is a vacancy page and `from` isn't one (a vacancy's "similar vacancies" keep the
 * list the visitor came from), else null.
 */
export function listToRemember(from: { pathname: string; search: string }, to: { pathname: string }): ListReturn | null {
  if (!isJobPage(to.pathname) || isJobPage(from.pathname)) return null;
  if (from.pathname.startsWith("/api/") || from.pathname.startsWith("/admin")) return null;
  return { list: `${from.pathname}${from.search}`, job: to.pathname };
}

/** A stored value, checked: only this site's own paths (never another site's address). */
export function parseListReturn(raw: string | null): ListReturn | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ListReturn>;
    if (typeof v.list !== "string" || typeof v.job !== "string") return null;
    if (!v.list.startsWith("/") || v.list.startsWith("//") || v.list.startsWith("/\\") || v.list.length > 2000) return null;
    return { list: v.list, job: v.job };
  } catch {
    return null;
  }
}

/**
 * Where "← Jobs" leads on the vacancy page `current`: the remembered list (its label "Jobs" for the
 * jobs pages, else "Back"), and whether the browser's back button does it (the visitor came straight
 * from that list, so going back also keeps their place in it).
 */
export function backTarget(stored: ListReturn | null, current: string): { href: string; label: string; history: boolean } {
  if (!stored) return { href: "/jobs", label: "Jobs", history: false };
  const path = stored.list.split("?")[0];
  return { href: stored.list, label: path === "/jobs" ? "Jobs" : "Back", history: stored.job === current };
}
