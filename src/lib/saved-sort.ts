/** The order of the /saved page's list (src/components/saved-jobs.tsx). No imports, so it is unit-tested on its own. */

/**
 * Open saved vacancies in the order chosen: "closing" (soonest closing date first, those without one last, then
 * newest saved), or "saved" (newest saved first, the list's own order). Pure, so it is unit-tested.
 */
export function sortSaved<T extends { id: number; deadline: string | Date | null }>(jobs: T[], savedOrder: number[], sort: "closing" | "saved"): T[] {
  const order = new Map(savedOrder.map((id, i) => [id, i]));
  const bySaved = (a: T, b: T) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
  if (sort === "saved") return [...jobs].sort(bySaved);
  const day = (d: T["deadline"]) => (d ? new Date(d).getTime() : Number.POSITIVE_INFINITY);
  return [...jobs].sort((a, b) => day(a.deadline) - day(b.deadline) || bySaved(a, b));
}
