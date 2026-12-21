/**
 * Deleting an account (server only): "Delete my account" on the account page (src/app/delete-account-actions.ts)
 * and "Delete account" in Admin → Subscribers (src/app/admin/actions.ts). One rule for both:
 *  - A running paid plan (a Stripe subscription in LIVE_STATUSES, not a free plan given by the owner) is never
 *    deleted here: Stripe would go on charging someone with no account. It is canceled first; once it has ended
 *    the account can be deleted (the retention clean-up deletes it 30 days after the end anyway). A trial or plan
 *    already set to end (cancel_at) still counts until it has ended, because it still runs until then.
 *  - A free plan given by the owner ends with the account.
 * The subscriber row goes, and with it everything that references it (on delete cascade, checked by a test):
 * saved searches and their names, saved jobs and their progress, the CV and its matches and reviews, sign-in links,
 * checkout references and links, billing flags, the alert history. Messages sent from the Contact and feedback
 * pages are kept, as the privacy page says, but without the address. An address that had a plan leaves a trial
 * marker (a one-way code, not the address) like the retention clean-up does (purgeStaleSubscribers in
 * src/lib/subscribers.ts), so deleting the account can't be used to get a second free trial.
 * Payment records stay with Stripe and Link (merchant of record); anonymous visit counts aren't linked to it.
 *
 * "Delete my account when my plan ends" (deleteWhenPlanEnds): for a running paid plan, the plan is set to end at
 * the end of its period in Stripe (no further charge; a free trial ends without a charge) and the account is
 * marked (delete_requested_at, migration 069). The daily job (deleteAccountsWhosePlanEnded) deletes marked
 * accounts once their plan has ended, through deleteAccount, so the rules above still hold. A plan resumed later
 * in Stripe clears the mark (writeSubscription in src/lib/billing/subscriptions.ts); "Keep my account" clears it too.
 */
import { sql, transaction } from "@/lib/db";
import { isLiveStatus, LIVE_STATUSES } from "@/lib/billing/statuses";
import { CheckoutStarted, closeOpenPages } from "@/lib/billing/checkout-links";
import { cancelAtPeriodEnd, isStripeConfigured, userStripeBudget, type BillingCallOptions } from "@/lib/billing/stripe";
import { writeTrialMarkers } from "@/lib/billing/trial-markers";
import { recordOpsEvent } from "@/lib/ops-events";

/** The member's message when a paid plan still runs (the page offers "Delete my account when my plan ends" instead once reloaded). */
export const CANCEL_FIRST =
  "Your plan or free trial is still running, so your account can't be deleted yet. Reload this page and choose “Delete my account when my plan ends”: your plan won't renew, and your account is deleted when it ends.";

/** A checkout that is open or just finished: its plan could still start (and be charged) with no account behind it. */
export const CHECKOUT_PENDING =
  "You have a checkout that is open or just finished, so your account can't be deleted right now. Close the payment page, or wait a few minutes for your plan to start and cancel it; then delete your account here.";

/** Stripe couldn't be asked to close an open payment page: nothing is deleted. */
export const TRY_AGAIN_SOON = "We couldn't check your open payment pages just now. Please try again in a minute.";

export type DeleteOutcome = "deleted" | "paid-plan" | "checkout" | "unavailable" | "gone";

/** Who deleted it, for the ops event (never the address). */
export type DeletedBy = "member" | "admin";

export async function deleteAccount(id: number, by: DeletedBy): Promise<DeleteOutcome> {
  // Stripe's payment pages still open for this account are closed first: paid after the delete, they would
  // start a plan (and charge) with no account behind it. A page completed meanwhile means a plan is on its way.
  if (isStripeConfigured()) {
    try {
      await closeOpenPages(id, userStripeBudget());
    } catch (e) {
      return e instanceof CheckoutStarted ? "checkout" : "unavailable";
    }
  }
  let noMarker = false;
  const outcome = await transaction(async (tx): Promise<DeleteOutcome> => {
    // Cancels of held-back subscriptions still to be confirmed by Stripe are retried from their flags by the
    // daily job: they stay (without the account) so the retry isn't lost with them.
    await tx`update billing_flags set subscriber_id = null where subscriber_id = ${id} and cancel_done_at is null and resolved_at is null`;
    // The plan and checkout checks are part of the delete itself, so a plan or page that starts between a check
    // and the delete can't slip through: a running paid plan, a payment page still open (a page closed above has
    // no session id any more), or one completed in the last minutes whose plan Stripe hasn't reported yet.
    const rows = await tx<{ email: string; had_plan: boolean }[]>`
      delete from subscribers s
      where s.id = ${id}
        and not (s.billing_status = any(${LIVE_STATUSES}) and not s.plan_gift and s.paddle_subscription_id is not null)
        and not exists (
          select 1 from paddle_checkouts c
          where c.subscriber_id = s.id and c.subscription_id is null
            and ((c.stripe_session_id is not null and c.completed_at is null and c.created_at > now() - interval '75 minutes')
              or c.completed_at > now() - interval '15 minutes'))
      returning s.email, had_plan(s) as had_plan`;
    if (!rows.length) {
      const [still] = await tx<{ live: boolean }[]>`
        select (billing_status = any(${LIVE_STATUSES}) and not plan_gift and paddle_subscription_id is not null) as live
        from subscribers where id = ${id}`;
      return !still ? "gone" : still.live ? "paid-plan" : "checkout";
    }
    const [row] = rows;
    // Without the marker secret no marker can be written. The member's request still wins (the clean-up, which
    // nobody asked for, waits instead); the owner sees it in Admin → Overview to set the secret.
    if (row.had_plan && !(await writeTrialMarkers(tx, [row.email]))) noMarker = true;
    // Messages stay without the address; a published quote loses its name and is withdrawn.
    await tx`update feedback set email = null, display_name = null, quote_ok = false where lower(trim(email)) = lower(${row.email})`;
    return "deleted";
  });
  // A routine deletion is no error, so it isn't shown in Admin → Overview's "Errors to look at" (a red
  // overview after every deletion would teach the owner to ignore it); only a missing trial marker is.
  if (outcome === "deleted" && noMarker) {
    await recordOpsEvent("accounts", `A deleted account (by ${by === "member" ? "the member" : "the admin"}) had a plan, but no trial marker could be written (ANALYTICS_SALT or CRON_SECRET missing), so the address could get a second free trial`);
  }
  return outcome;
}

// ── Deleting when the plan ends ──────────────────────────────

export type DeleteLater =
  /** Marked; the plan ends on `endsAt` (null when no date is known yet) without renewing, and the account goes then. */
  | { outcome: "scheduled"; endsAt: Date | null }
  /** No running paid plan: the account can be deleted at once instead. */
  | { outcome: "no-plan" }
  /** Stripe couldn't be asked to cancel the plan at its end: nothing was changed. */
  | { outcome: "unavailable" }
  | { outcome: "gone" };

type PlanRow = {
  billing_status: string; plan_gift: boolean; paddle_subscription_id: string | null;
  cancel_at: Date | null; trial_ends_at: Date | null; current_period_end: Date | null;
};

/** The date a running plan ends on if it doesn't renew: its scheduled end, else the end of the trial or period. Pure. */
export function planEndDate(a: { billing_status: string; cancel_at: Date | string | null; trial_ends_at: Date | string | null; current_period_end: Date | string | null }): Date | null {
  const d = a.cancel_at ?? (a.billing_status === "trialing" ? a.trial_ends_at ?? a.current_period_end : a.current_period_end);
  return d ? new Date(d) : null;
}

/**
 * "Delete my account when my plan ends" (the account page and Admin → Subscribers): the running paid plan is set to
 * end at the end of its period in Stripe (unless it already is), then the account is marked for the daily job.
 * Stripe first: a mark without the cancel would leave a plan that renews. `opts`: Stripe's time limits (a member
 * waiting: userStripeBudget()).
 */
export async function deleteWhenPlanEnds(id: number, by: DeletedBy, opts: BillingCallOptions = {}): Promise<DeleteLater> {
  const [s] = await sql<PlanRow[]>`
    select billing_status, plan_gift, paddle_subscription_id, cancel_at, trial_ends_at, current_period_end from subscribers where id = ${id}`;
  if (!s) return { outcome: "gone" };
  if (!isLiveStatus(s.billing_status) || s.plan_gift || !s.paddle_subscription_id) return { outcome: "no-plan" };
  let endsAt = planEndDate(s);
  if (!s.cancel_at) {
    if (!isStripeConfigured()) return { outcome: "unavailable" };
    try {
      const snap = await cancelAtPeriodEnd(s.paddle_subscription_id, opts);
      const at = snap.scheduled_change?.action === "cancel" ? snap.scheduled_change.effective_at : null;
      if (at) {
        endsAt = new Date(at);
        // Shown at once; Stripe's webhook for the change brings the same date.
        await sql`update subscribers set cancel_at = ${endsAt} where id = ${id} and paddle_subscription_id = ${s.paddle_subscription_id} and cancel_at is null`;
      }
    } catch (e) {
      console.error("delete when plan ends: cancel failed", (e as Error).message);
      return { outcome: "unavailable" };
    }
  }
  const marked = await sql`update subscribers set delete_requested_at = now(), delete_requested_by = ${by} where id = ${id} returning id`;
  return marked.length ? { outcome: "scheduled", endsAt } : { outcome: "gone" };
}

/** "Keep my account": the mark goes; the plan stays set to end (it can be started again afterwards). False when there was none. */
export async function keepAccount(id: number): Promise<boolean> {
  const rows = await sql`update subscribers set delete_requested_at = null, delete_requested_by = null where id = ${id} and delete_requested_at is not null returning id`;
  return rows.length > 0;
}

/**
 * The daily job: deletes the marked accounts whose paid plan has ended (deleteAccount's own checks still apply, so
 * a plan that still runs, or a checkout under way, keeps the account until a later run).
 */
export async function deleteAccountsWhosePlanEnded(limit = 200): Promise<{ deleted: number; waiting: number }> {
  const rows = await sql<{ id: number; by: string | null }[]>`
    select id::int as id, delete_requested_by as by from subscribers
    where delete_requested_at is not null
      -- Any running plan keeps the account, a free one given after the request too.
      and not (billing_status = any(${LIVE_STATUSES}))
    order by delete_requested_at limit ${limit}`;
  let deleted = 0, waiting = 0;
  for (const r of rows) {
    const outcome = await deleteAccount(r.id, r.by === "admin" ? "admin" : "member");
    if (outcome === "deleted" || outcome === "gone") deleted++;
    else waiting++;
  }
  return { deleted, waiting };
}
