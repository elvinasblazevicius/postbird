/**
 * The alert button's words after "Email me": the vacancies a landing page lists ("new remote jobs", "new UNICEF
 * jobs", "new jobs in Kenya"), "new jobs for this search" once the visitor has chosen filters, else everything.
 * A landing page's own filters make a scoped search too, so it never offers "all new vacancies" there.
 */
export function alertButtonTitle(userFilters: number, landing: string | undefined, scoped: boolean): string {
  if (userFilters > 0) return "new jobs for this search";
  if (landing) return landing;
  return scoped ? "new jobs for this search" : "all new vacancies";
}
