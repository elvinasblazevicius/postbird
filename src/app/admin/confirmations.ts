/**
 * "Send confirmation emails to unconfirmed sign-ups" (Admin → Subscribers): which addresses a click may email.
 * Server only; tested in tests/integration/admin-insights.test.ts.
 */
import { sql } from "@/lib/db";

/** An unconfirmed address gets a confirmation email at most once in this many hours, however often the button is pressed. */
export const CONFIRMATION_RESEND_HOURS = 24;
/** Confirmation emails resent per click: one Resend batch request, well within the host's time limit. */
export const RESEND_CONFIRMATIONS_LIMIT = 100;

export type PendingConfirmation = { id: number; email: string; confirm_token: string; wants_alerts: boolean; premium_waitlist: boolean; prev_sent_at: Date | null };

const DUE = () => sql`status = 'pending' and confirm_token is not null
  and (confirm_sent_at is null or confirm_sent_at < now() - make_interval(hours => ${CONFIRMATION_RESEND_HOURS}))`;

/**
 * Claims the unconfirmed sign-ups that haven't been sent a confirmation email in the last CONFIRMATION_RESEND_HOURS
 * (the sign-up's own email counts) by stamping confirm_sent_at first, so a second click at the same moment can't
 * email them too. `prev_sent_at` is what to put back if the email then isn't sent.
 */
export async function claimPendingConfirmations(limit = RESEND_CONFIRMATIONS_LIMIT): Promise<PendingConfirmation[]> {
  return sql<PendingConfirmation[]>`
    update subscribers s set confirm_sent_at = now()
    from (
      select id, confirm_sent_at as prev_sent_at from subscribers
      where ${DUE()}
      order by id limit ${limit}
      for update skip locked
    ) p
    where s.id = p.id
    returning s.id::int as id, s.email, s.confirm_token, s.wants_alerts, s.premium_waitlist, p.prev_sent_at`;
}

/** Gives a claimed address back (its previous send time) when its email wasn't sent. */
export async function releaseConfirmation(id: number, prevSentAt: Date | null): Promise<void> {
  await sql`update subscribers set confirm_sent_at = ${prevSentAt} where id = ${id}`;
}

/** Unconfirmed sign-ups a click could email right now, and those emailed too recently to email again yet. */
export async function confirmationsWaiting(): Promise<{ due: number; recent: number }> {
  const [r] = await sql<{ due: number; recent: number }[]>`
    select count(*) filter (where ${DUE()})::int as due,
           count(*) filter (where status = 'pending' and confirm_token is not null and not (${DUE()}))::int as recent
    from subscribers`;
  return r;
}
