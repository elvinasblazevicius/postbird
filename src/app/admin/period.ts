import { sql } from "@/lib/db";

/** Days in the admin's figures start at midnight here (the operator's time zone, UTC+7). */
export const ADMIN_TZ = "Asia/Ho_Chi_Minh";

export const PERIODS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "7", label: "7 days" },
  { key: "30", label: "30 days" },
  { key: "90", label: "90 days" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];

/**
 * The window the figures cover: today or yesterday (midnight to midnight in ADMIN_TZ), or the last
 * 7, 30 or 90 days counted in whole days, today included. `range(col)` is the SQL test for a timestamp column.
 */
export function periodOf(raw: string | undefined) {
  const key: PeriodKey = (PERIODS.map((p) => p.key) as string[]).includes(raw ?? "") ? (raw as PeriodKey) : "30";
  const today = sql`(date_trunc('day', now() at time zone ${ADMIN_TZ}) at time zone ${ADMIN_TZ})`;
  const days = key === "today" ? 1 : key === "yesterday" ? 1 : Number(key);
  const from = key === "yesterday" ? sql`(${today} - interval '1 day')` : sql`(${today} - make_interval(days => ${days - 1}))`;
  const until = key === "yesterday" ? today : sql`now()`;
  const range = (col: string) => sql`${sql.unsafe(col)} >= ${from} and ${sql.unsafe(col)} < ${until}`;
  // The same length of time just before, for the ▲/▼ comparison (today: yesterday up to this time of day).
  const prevRange = (col: string) =>
    sql`${sql.unsafe(col)} >= ${from} - make_interval(days => ${days}) and ${sql.unsafe(col)} < ${until} - make_interval(days => ${days})`;
  const title = key === "today" ? "today" : key === "yesterday" ? "yesterday" : `the last ${days} days`;
  // The same as it reads inside a sentence: "what happened today", "what happened in the last 30 days".
  const when = key === "today" || key === "yesterday" ? title : `in ${title}`;
  // The same window as dates (YYYY-MM-DD in ADMIN_TZ), for Meta's ad spend.
  const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: ADMIN_TZ });
  const sinceDate = key === "yesterday" ? day(1) : day(days - 1);
  const untilDate = key === "yesterday" ? day(1) : day(0);
  return { key, days, from, until, range, prevRange, title, when, hourly: key === "today" || key === "yesterday", sinceDate, untilDate };
}

export type Period = ReturnType<typeof periodOf>;
/** The SQL test "this timestamp column is inside the period". */
export type Range = Period["range"];
