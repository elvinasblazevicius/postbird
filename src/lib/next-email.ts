/**
 * "Next email: …" on the account page: when the next alert or weekly email can come. Pure, so it is unit-tested.
 * The times follow the scheduled jobs: the daily email run starts at 06:23 UTC (.github/workflows/scheduled.yml),
 * with a backup start at 06:40 (netlify/functions/kick-scheduled-jobs.mts), and later runs at 09:23 and 12:23 UTC
 * send only to subscribers who had nothing new earlier that day (src/lib/digest.ts). An email goes out only when
 * there is something new, so the line always says so.
 * Paid alerts are due by "alert days" that start at 06:00 UTC (runAlerts): daily, once per alert day; weekly, 7
 * alert days after the last one. The free weekly email goes out on Mondays (UTC).
 */

const DAY_MS = 86_400_000;
const ALERT_DAY_STARTS_HOUR_UTC = 6;
/** The first email run of the day ends by about then (UTC minutes after midnight): "around 06:30 UTC". */
const FIRST_RUN_DONE = 6 * 60 + 45;
/** The last fallback run of the day ends by about then: "by about 13:00 UTC". */
const LAST_RUN_DONE = 13 * 60;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Days since 1970 of a UTC calendar date. */
const dayNumber = (d: Date) => Math.floor(d.getTime() / DAY_MS);
/** The alert day (as a day number) a moment belongs to: days start at 06:00 UTC. */
const alertDay = (d: Date) => Math.floor((d.getTime() - ALERT_DAY_STARTS_HOUR_UTC * 3_600_000) / DAY_MS);
const minutesOfDay = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();

/** "today", "tomorrow", or "Monday, 28 Dec" for a UTC calendar day (a day number), seen from `now`. */
function dayWords(day: number, now: Date): string {
  const diff = day - dayNumber(now);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  const d = new Date(day * DAY_MS);
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** The next email run that can send, for someone due now: "today around 06:30 UTC", "today by about 13:00 UTC" or tomorrow morning. */
function dueNow(now: Date): string {
  const m = minutesOfDay(now);
  if (m < FIRST_RUN_DONE) return "today around 06:30 UTC";
  if (m < LAST_RUN_DONE) return "today by about 13:00 UTC";
  return "tomorrow around 06:30 UTC";
}

/** When the email on a given calendar day (day number) comes, seen from `now`. */
function onDay(day: number, now: Date): string {
  return day <= dayNumber(now) ? dueNow(now) : `${dayWords(day, now)} around 06:30 UTC`;
}

export type NextEmailInput =
  | { kind: "daily" | "weekly"; /** The last paid alert (the latest last_sent_at of the searches). */ lastSentAt: Date | string | null; now?: Date }
  | { kind: "free-weekly"; /** The last free weekly email. */ lastSentAt: Date | string | null; now?: Date };

/** "Next email: tomorrow around 06:30 UTC, only if there's something new." */
export function nextEmailLine(input: NextEmailInput): string {
  const now = input.now ?? new Date();
  const last = input.lastSentAt ? new Date(input.lastSentAt) : null;
  let when: string;
  if (input.kind === "free-weekly") {
    // Monday of this week (UTC), as a day number.
    const monday = dayNumber(now) - ((now.getUTCDay() + 6) % 7);
    const sentThisWeek = last !== null && dayNumber(last) >= monday;
    when = !sentThisWeek && dayNumber(now) === monday ? dueNow(now) : `${dayWords(monday + 7, now)} around 06:30 UTC`;
    // dueNow after the last run of a Monday says "tomorrow": the next one is a week later.
    if (when === "tomorrow around 06:30 UTC" && dayNumber(now) === monday) when = `${dayWords(monday + 7, now)} around 06:30 UTC`;
  } else if (!last) {
    when = dueNow(now);
  } else {
    const nextAlertDay = alertDay(last) + (input.kind === "daily" ? 1 : 7);
    // An alert day D starts at 06:00 UTC on the calendar day D: its first run is then.
    when = nextAlertDay <= alertDay(now) ? dueNow(now) : onDay(nextAlertDay, now);
  }
  return `Next email: ${when}, only if there's something new.`;
}
