/**
 * Unread feedback (Admin navigation). There is no "read" mark on a message: the highest message number the
 * owner had when last opening Admin → Feedback is kept in `settings`, and a message with a higher number is
 * unread. By number, not by time: a cancel reason is stored with the day only (src/app/cancel-actions.ts).
 * Server only.
 */
import { sql } from "@/lib/db";

export const FEEDBACK_SEEN_KEY = "admin_feedback_seen_id";

/** Messages that arrived since Admin → Feedback was last opened (all of them before its first opening). */
export async function feedbackUnread(): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from feedback
    where id > coalesce((select value::bigint from settings where key = ${FEEDBACK_SEEN_KEY}), 0)
      -- Suspected spam doesn't count. (Read this way it also works in the minutes before migration 070 is applied.)
      and not coalesce((to_jsonb(feedback)->>'spam')::boolean, false)`;
  return row?.n ?? 0;
}

/** Marks every message so far as seen; returns the highest number seen before (null: never opened), so the page can mark what is new. */
export async function markFeedbackSeen(): Promise<number | null> {
  const [prev] = await sql<{ value: string }[]>`select value from settings where key = ${FEEDBACK_SEEN_KEY}`;
  await sql`
    insert into settings (key, value, updated_at) values (${FEEDBACK_SEEN_KEY}, (select coalesce(max(id), 0)::text from feedback), now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  const n = prev ? Number(prev.value) : NaN;
  return Number.isFinite(n) ? n : null;
}
