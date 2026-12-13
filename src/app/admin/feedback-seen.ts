/**
 * Unread feedback (Admin navigation). There is no "read" mark on a message: the time the owner last opened
 * Admin → Feedback is kept in `settings`, and a message that arrived after it is unread. Server only.
 */
import { sql } from "@/lib/db";

export const FEEDBACK_SEEN_KEY = "admin_feedback_seen_at";

/** Messages that arrived since Admin → Feedback was last opened (all of them before its first opening). */
export async function feedbackUnread(): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from feedback
    -- A cancel reason is stored with the day only (not the time): one from the day of the last visit still counts, so none is missed.
    where case when kind = 'cancel' then created_at >= date_trunc('day', coalesce((select value::timestamptz from settings where key = ${FEEDBACK_SEEN_KEY}), '-infinity'::timestamptz))
               else created_at > coalesce((select value::timestamptz from settings where key = ${FEEDBACK_SEEN_KEY}), '-infinity'::timestamptz) end`;
  return row?.n ?? 0;
}

/** Marks everything up to now as seen; returns when the page was opened before (null: never), so it can mark what is new. */
export async function markFeedbackSeen(): Promise<Date | null> {
  const [prev] = await sql<{ value: string }[]>`select value from settings where key = ${FEEDBACK_SEEN_KEY}`;
  await sql`
    insert into settings (key, value, updated_at) values (${FEEDBACK_SEEN_KEY}, ${new Date().toISOString()}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  const at = prev ? new Date(prev.value) : null;
  return at && Number.isFinite(at.getTime()) ? at : null;
}
