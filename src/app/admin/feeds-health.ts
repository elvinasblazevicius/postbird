/**
 * Feeds that have gone quiet (Admin → Overview and Feeds). A failed read is already a warning; these two are the
 * failures that look like success: a feed that reads fine but is empty, and a feed that keeps repeating old items.
 * Server only; the rule itself (feedProblem) is pure and unit-tested.
 */
import { sql } from "@/lib/db";

/** Imports run every 2 hours: a feed that has listed nothing for this long has been empty on about six runs in a row. */
export const EMPTY_HOURS = 12;
/** Never warn about "nothing new" sooner than this many days, however busy the feed usually is. */
export const QUIET_FLOOR_DAYS = 3;
/** ...and always by this many, however rarely it used to bring something. */
export const QUIET_CAP_DAYS = 45;
/** For a feed with too little history to know its rhythm (fewer than MIN_HISTORY_DAYS days with something new). */
export const QUIET_DEFAULT_DAYS = 14;
const MIN_HISTORY_DAYS = 4;
/** Only this much history is looked at. */
export const HISTORY_DAYS = 180;

export type FeedHistory = {
  id: number;
  name: string;
  createdAt: Date;
  lastSyncedAt: Date | null;
  lastStatus: string | null;
  lastItemCount: number | null;
  /** When an import last found any item of this feed. */
  lastItemAt: Date | null;
  /** When this feed last brought a vacancy it hadn't listed before. */
  lastNewAt: Date | null;
  /** The days (YYYY-MM-DD, UTC, oldest first) in the last HISTORY_DAYS on which it brought something new. */
  newDays: string[];
};

export type FeedProblem =
  | { kind: "empty"; since: Date; hours: number }
  | { kind: "quiet"; since: Date | null; days: number; allowed: number; usualGap: number | null };

const DAY = 86_400_000;

/**
 * How many days without a new vacancy this feed is allowed, from its own history: twice its usual longest wait
 * between days with something new (the 90th percentile of those waits, so one old outage doesn't stretch it),
 * never under QUIET_FLOOR_DAYS or over QUIET_CAP_DAYS. Too little history: QUIET_DEFAULT_DAYS.
 */
export function quietDaysAllowed(newDays: string[]): { allowed: number; usualGap: number | null } {
  const days = [...new Set(newDays)].sort();
  if (days.length < MIN_HISTORY_DAYS) return { allowed: QUIET_DEFAULT_DAYS, usualGap: null };
  const gaps = days.slice(1).map((d, i) => Math.round((Date.parse(d) - Date.parse(days[i])) / DAY)).sort((a, b) => a - b);
  const usualGap = gaps[Math.min(gaps.length - 1, Math.ceil(gaps.length * 0.9) - 1)];
  return { allowed: Math.min(QUIET_CAP_DAYS, Math.max(QUIET_FLOOR_DAYS, usualGap * 2)), usualGap };
}

/** What is wrong with an active feed whose last read succeeded, or null. An empty feed is reported as empty, not also as quiet. */
export function feedProblem(f: FeedHistory, now: Date = new Date()): FeedProblem | null {
  // A failed read has its own warning, and a feed never read yet has nothing to judge.
  if (f.lastStatus !== "ok" || !f.lastSyncedAt) return null;
  const t = now.getTime();
  if (f.lastItemCount === 0) {
    const since = f.lastItemAt ?? f.createdAt;
    const hours = (t - since.getTime()) / 3_600_000;
    if (hours >= EMPTY_HOURS) return { kind: "empty", since, hours: Math.floor(hours) };
  }
  const { allowed, usualGap } = quietDaysAllowed(f.newDays);
  const since = f.lastNewAt ?? f.createdAt;
  const days = Math.floor((t - since.getTime()) / DAY);
  return days >= allowed ? { kind: "quiet", since: f.lastNewAt, days, allowed, usualGap } : null;
}

/** "empty on its last imports (nothing listed for 14 hours)" / "nothing new for 9 days (it usually brings something every 2 days or sooner)". */
export function feedProblemText(p: FeedProblem): string {
  if (p.kind === "empty") {
    return `returned no items on its last imports (nothing listed for ${p.hours >= 48 ? `${Math.floor(p.hours / 24)} days` : `${p.hours} hours`})`;
  }
  const usual = p.usualGap === null ? "" : p.usualGap <= 1 ? " (it usually brings something every day)" : ` (it usually brings something within ${p.usualGap} days)`;
  return p.since ? `no new vacancy for ${p.days} days${usual}` : `no vacancy yet, ${p.days} days after it was added`;
}

/** Every active feed with what the rule needs. One pass over job_sources, grouped by feed. */
export async function feedHistories(): Promise<FeedHistory[]> {
  const rows = await sql<{
    id: number; name: string; created_at: Date; last_synced_at: Date | null; last_status: string | null; last_item_count: number | null;
    last_item_at: Date | null; last_new_at: Date | null; new_days: string[] | null;
  }[]>`
    with src as (
      select feed_id, max(last_seen_at) as last_item_at, max(first_seen_at) as last_new_at,
             array_agg(distinct to_char(first_seen_at at time zone 'UTC', 'YYYY-MM-DD'))
               filter (where first_seen_at >= now() - make_interval(days => ${HISTORY_DAYS})) as new_days
      from job_sources group by feed_id
    )
    select f.id::int as id, f.name, f.created_at, f.last_synced_at, f.last_status, f.last_item_count,
           src.last_item_at, src.last_new_at, src.new_days
    from feeds f left join src on src.feed_id = f.id
    where f.is_active order by f.id`;
  return rows.map((r) => ({
    id: r.id, name: r.name, createdAt: r.created_at, lastSyncedAt: r.last_synced_at, lastStatus: r.last_status, lastItemCount: r.last_item_count,
    lastItemAt: r.last_item_at, lastNewAt: r.last_new_at, newDays: r.new_days ?? [],
  }));
}

export type StaleFeed = { id: number; name: string; problem: FeedProblem; text: string };

/** The active feeds that read fine but are empty or have brought nothing new for longer than their own rhythm allows. */
export async function staleFeeds(now: Date = new Date()): Promise<StaleFeed[]> {
  const out: StaleFeed[] = [];
  for (const f of await feedHistories()) {
    const problem = feedProblem(f, now);
    if (problem) out.push({ id: f.id, name: f.name, problem, text: feedProblemText(problem) });
  }
  return out;
}
