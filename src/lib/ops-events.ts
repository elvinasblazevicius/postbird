/**
 * Unexpected errors, shown on Admin → Overview (server only). The Stripe
 * webhook and the scheduled jobs (import, emails) record one here when they
 * fail in a way they don't handle themselves, so a problem shows up without an
 * external monitoring service. One open row per source and message (a repeat
 * counts up); the message must not contain personal data (no addresses, no
 * payloads). See db/migrations/012_ops_and_canonical_email.sql.
 */
import { sql, type Db } from "@/lib/db";

/** "accounts": a deleted account whose trial marker couldn't be written (src/lib/delete-account.ts); routine deletions aren't recorded. */
export type OpsSource = "webhook" | "sync" | "emails" | "ai" | "accounts";

/** Records (or counts again) an unexpected error. Never throws: recording must not hide the original error. */
export async function recordOpsEvent(source: OpsSource, message: string): Promise<void> {
  // Anything shaped like an email address is masked, in case an error message quoted one.
  const msg = (message || "unknown error").replace(/[^\s@<>"'()]+@[^\s@<>"'()]+/g, "[address]").replace(/\s+/g, " ").trim().slice(0, 500);
  try {
    await sql`
      insert into ops_events (source, message) values (${source}, ${msg})
      on conflict (source, message) where resolved_at is null
      do update set count = ops_events.count + 1, last_at = now()`;
  } catch (e) {
    console.error("ops event not recorded", (e as Error).message);
  }
}

export type OpsEvent = { id: number; source: OpsSource; message: string; count: number; first_at: Date; last_at: Date };

/**
 * The open ones, newest first. Throws when they can't be read: Admin → Overview must then say that it couldn't
 * check, never that there are none (an empty list here used to turn a database error into "No errors").
 */
export async function readOpenOpsEvents(limit = 20, db: Db = sql): Promise<OpsEvent[]> {
  return db<OpsEvent[]>`
    select id::int as id, source, message, count, first_at, last_at from ops_events
    where resolved_at is null order by last_at desc limit ${limit}`;
}

/**
 * The open ones, newest first, or an empty list when they can't be read. Only for callers that show nothing
 * either way; a page that reports "no errors" must use readOpenOpsEvents.
 */
export async function openOpsEvents(limit = 20): Promise<OpsEvent[]> {
  return readOpenOpsEvents(limit).catch(() => []);
}

export async function resolveOpsEvent(id: number): Promise<void> {
  await sql`update ops_events set resolved_at = now() where id = ${id} and resolved_at is null`;
}

/** Several errors at once (Admin → Overview's "Mark all dealt with": the ones it showed). */
export async function resolveOpsEvents(ids: number[]): Promise<void> {
  await sql`update ops_events set resolved_at = now() where id = any(${ids}::bigint[]) and resolved_at is null`;
}

/** Resolved rows are kept 90 days (called by the scheduled clean-up). */
export async function purgeOpsEvents(): Promise<void> {
  await sql`delete from ops_events where resolved_at < now() - interval '90 days'`;
}
