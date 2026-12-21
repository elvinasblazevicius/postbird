/**
 * Closing dates are calendar days in the employer's own time zone, which the site mostly doesn't know
 * ("12/21/2026 23:59 (New York time)" is 04:59 UTC on the 22nd). A vacancy stays listed until its closing
 * day has ended in the latest time zone an employer plausibly uses, US Pacific time, so a vacancy that
 * can still be applied to is never hidden. "Closes today" and "Closed" count days the same way.
 * No imports, so client components can use it.
 */
export const OPEN_DAY_ZONE = "America/Los_Angeles";

const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: OPEN_DAY_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** Today's date (YYYY-MM-DD) for closing dates: a vacancy closing on this day or later is still open. */
export function openDayToday(now: Date = new Date()): string {
  return fmt.format(now);
}
