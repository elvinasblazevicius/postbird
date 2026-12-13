/**
 * Two analytics events the admin's paid-plan figures are counted from (server only). They live in `events`,
 * which is kept, while a subscriber's row is deleted 30 days after their plan ends: counted from the rows,
 * "trials that became paid" lost its unpaid trials month by month and crept towards 100%.
 *
 *  - `first_payment` (props: plan, sub): a subscription turned active for the first time, i.e. Paddle took
 *    its first payment (transitionEffects().firstPayment in ./subscriptions.ts).
 *  - `subscription_canceled` gains `paid`: whether that subscription had ever been paid for.
 *
 * Neither ever throws: they are recorded after the billing change has been committed, and a failure here
 * must not turn Paddle's webhook into an error (it would be retried and the change is already applied).
 *
 * `sub` is a one-way code of the Paddle subscription id, keyed with the site's secret: it lets a later
 * cancellation find the payment of the same subscription without storing the id, an address or anything
 * else about the person with the counts.
 */
import { createHash } from "node:crypto";
import { recordEvent } from "@/lib/analytics";
import { sql } from "@/lib/db";
import { sharedSecret } from "@/lib/server-secret";
import type { BillingStatus } from "@/lib/billing/statuses";

/** null without a server secret (a code made with a constant would be the same as no key): the events then go without it. */
export function subscriptionKey(subscriptionId: string): string | null {
  const secret = sharedSecret();
  return secret ? createHash("sha256").update(`sub|${subscriptionId}|${secret}`).digest("hex").slice(0, 20) : null;
}

/** The subscription's first payment went through. */
export async function recordFirstPayment(subscriptionId: string, plan: string | null): Promise<void> {
  try {
    const sub = subscriptionKey(subscriptionId);
    // Once per subscription: a renewal that failed and was then paid also turns the plan active again.
    if (sub && (await sql`select 1 from events where type = 'first_payment' and props->>'sub' = ${sub} limit 1`).length) return;
    await recordEvent({ type: "first_payment", props: { plan, ...(sub ? { sub } : {}) } });
  } catch (e) {
    console.warn("payment event not recorded", (e as Error).message);
  }
}

/**
 * Whether a subscription that is ending was ever paid for: a first payment was recorded for it, or it was
 * active or paused just before (a plan only becomes active once Paddle has been paid, which also covers
 * plans whose first payment came before these events were recorded). A trial that ends, and a trial whose
 * first payment failed (it goes from the trial to "past due" and is then canceled), were never paid.
 */
export async function wasPaid(subscriptionId: string, prevStatus: BillingStatus): Promise<boolean> {
  if (prevStatus === "active" || prevStatus === "paused") return true;
  const key = subscriptionKey(subscriptionId);
  if (!key) return false;
  const rows = await sql`select 1 from events where type = 'first_payment' and props->>'sub' = ${key} limit 1`;
  return rows.length > 0;
}

/** The subscription ended (the same `subscription_canceled` event as before, now saying whether it had been paid for). */
export async function recordPlanEnded(subscriptionId: string, prevStatus: BillingStatus, props: Record<string, unknown>): Promise<void> {
  try {
    // If the look-up fails the event is still recorded, without `paid`: the admin then shows it as "not known".
    const paid = await wasPaid(subscriptionId, prevStatus).catch(() => null);
    await recordEvent({ type: "subscription_canceled", props: { ...props, ...(paid === null ? {} : { paid }) } });
  } catch (e) {
    console.warn("payment event not recorded", (e as Error).message);
  }
}
