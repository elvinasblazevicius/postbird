/**
 * Deleting an account (server only): "Delete my account" on the account page (src/app/delete-account-actions.ts)
 * and "Delete account" in Admin → Subscribers (src/app/admin/actions.ts). One rule for both:
 *  - A running paid plan (a Stripe subscription in LIVE_STATUSES, not a free plan given by the owner) is never
 *    deleted here: Stripe would go on charging someone with no account. It is canceled first; once it has ended
 *    the account can be deleted (the retention clean-up deletes it 30 days after the end anyway). A trial or plan
 *    already set to end (cancel_at) still counts until it has ended, because it still runs until then.
 *  - A free plan given by the owner ends with the account.
 * The subscriber row goes, and with it everything that references it (on delete cascade, checked by a test):
 * saved searches and their names, saved jobs and notes, the CV and its matches and reviews, sign-in links,
 * checkout references and links, billing flags, the alert history. Messages sent from the Contact and feedback
 * pages are kept, as the privacy page says, but without the address. An address that had a plan leaves a trial
 * marker (a one-way code, not the address) like the retention clean-up does (purgeStaleSubscribers in
 * src/lib/subscribers.ts), so deleting the account can't be used to get a second free trial.
 * Payment records stay with Stripe and Link (merchant of record); anonymous visit counts aren't linked to it.
 */
import { transaction } from "@/lib/db";
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { writeTrialMarkers } from "@/lib/billing/trial-markers";
import { recordOpsEvent } from "@/lib/ops-events";

/** The member's message when a paid plan still runs: "Cancel your plan" is in the Plan and billing section above the delete section. */
export const CANCEL_FIRST =
  "Your paid plan is still running, so your account can't be deleted yet. If you haven't yet, cancel it under “Cancel your plan” above. Once the plan has ended you can delete your account here (we also delete it 30 days after the plan ends).";

export type DeleteOutcome = "deleted" | "paid-plan" | "gone";

/** Who deleted it, for the ops event (never the address). */
export type DeletedBy = "member" | "admin";

export async function deleteAccount(id: number, by: DeletedBy): Promise<DeleteOutcome> {
  let noMarker = false;
  const outcome = await transaction(async (tx): Promise<DeleteOutcome> => {
    // The plan check is part of the delete itself, so a plan that starts between a check and the delete can't slip through.
    const rows = await tx<{ email: string; had_plan: boolean }[]>`
      delete from subscribers
      where id = ${id}
        and not (billing_status = any(${LIVE_STATUSES}) and not plan_gift and paddle_subscription_id is not null)
      returning email, had_plan(subscribers) as had_plan`;
    if (!rows.length) {
      const [still] = await tx`select 1 from subscribers where id = ${id}`;
      return still ? "paid-plan" : "gone";
    }
    const [row] = rows;
    // Without the marker secret no marker can be written. The member's request still wins (the clean-up, which
    // nobody asked for, waits instead); the owner sees it in Admin → Overview to set the secret.
    if (row.had_plan && !(await writeTrialMarkers(tx, [row.email]))) noMarker = true;
    await tx`update feedback set email = null where lower(trim(email)) = lower(${row.email})`;
    return "deleted";
  });
  if (outcome === "deleted") {
    await recordOpsEvent("accounts", by === "member" ? "Account deleted by member on the account page" : "Account deleted in Admin → Subscribers");
    if (noMarker) await recordOpsEvent("accounts", "A deleted account had a plan, but no trial marker could be written (ANALYTICS_SALT or CRON_SECRET missing), so the address could get a second free trial");
  }
  return outcome;
}
