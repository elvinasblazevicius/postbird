/** Stored values in the owner's words (no imports, so they are unit-tested). */

/** How an import run was started, in the owner's words (stored: "cli" for the scheduled job, "manual" for the button). */
export function triggerWords(trigger: string): string {
  return trigger === "manual" ? "started by you" : trigger === "cli" || trigger === "cron" || trigger === "scheduled" ? "automatic" : trigger;
}

/** "week of 7 Dec" for a weekly email's stored week ("2026-W50": ISO week, starting on Monday). */
export function weekWords(periodKey: string): string {
  const m = /^(\d{4})-W(\d{2})$/.exec(periodKey);
  if (!m) return periodKey;
  // ISO week 1 is the week with 4 January; its Monday, plus the weeks since.
  const jan4 = new Date(Date.UTC(Number(m[1]), 0, 4));
  const monday = new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86_400_000 + (Number(m[2]) - 1) * 7 * 86_400_000);
  const thisYear = new Date().getUTCFullYear() === monday.getUTCFullYear();
  return `week of ${monday.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC", ...(thisYear ? {} : { year: "numeric" }) })}`;
}
