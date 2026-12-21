/**
 * "Closes today", "Closes tomorrow", "Closes in 5 days": a closing date in words, worked out from a given
 * "today". The server's pages use today in UTC (daysUntil in src/lib/site.ts); LocalCloses
 * (src/components/local-closes.tsx) says it again in the visitor's own time zone once the page has loaded, so in
 * Asia a vacancy that closed yesterday there no longer says "Closes today" (and in the Americas one closing
 * today doesn't say "tomorrow" in the evening). Pure, and safe in the browser.
 */

/** Today's date ("2026-12-22") on this device's clock and time zone. */
export function localTodayISO(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Whole days from `today` to `deadline` (both "YYYY-MM-DD"): 0 on the day itself, negative once it has passed. */
export function daysBetween(deadline: string, today: string): number {
  return Math.round((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/**
 * The lead words for `n` days left. "card": a list card, which shows the date beside them, so past 60 days just
 * "Closes"; "page": a vacancy's own page, which says how many days at any distance (the date is on the line under it).
 * "Closed" once the day has passed.
 */
export function closesLead(n: number, variant: "card" | "page", lastHours = false): string {
  // Its closing day is over here but not yet everywhere (it stays listed until the day ends in US Pacific time).
  if (lastHours) return "Closing now";
  if (n < 0) return "Closed";
  if (n === 0) return "Closes today";
  if (n === 1) return "Closes tomorrow";
  return variant === "card" && n > 60 ? "Closes" : `Closes in ${n} days`;
}
