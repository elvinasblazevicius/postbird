import { after } from "next/server";
import { verifyStripeSignature, WEBHOOK_STRIPE_TIMEOUT_MS } from "@/lib/billing/stripe";
import { toBillingEvent } from "@/lib/billing/stripe-events";
import { confirmationNotSent, confirmationSent, sendPaidConfirmation, sendWelcomeEmail } from "@/lib/billing/notices";
import { cancelFlaggedSubscription, handleBillingEvent, welcomeNotSent, welcomeSent, type BillingEvent } from "@/lib/billing/subscriptions";
import { recordOpsEvent } from "@/lib/ops-events";
import { readCapped } from "@/lib/read-capped";

export const dynamic = "force-dynamic";

/** Larger bodies are not Stripe events this site needs (subscription events are a few KB). */
const MAX_BODY_BYTES = 512 * 1024;

const reply = (status: number, body = "") => new Response(body, { status, headers: { "cache-control": "no-store" } });

/**
 * Stripe webhook (endpoint URL /api/stripe/webhook). Verifies the Stripe-Signature header on the
 * raw body, then records the event once (by its id) and mirrors the subscription onto the
 * subscriber, both in one transaction (see handleBillingEvent).
 * Answers quickly: the database work is a few small queries (plus at most three calls to Stripe's
 * API before it, each given up after WEBHOOK_STRIPE_TIMEOUT_MS), and emails (welcome, or a
 * confirmation link for an address the checkout didn't create) and canceling a subscription that
 * must not run happen after the response.
 * Status codes: 200 handled or ignored, 401 bad signature, 400 unreadable body, 413 body over
 * 512 KB, 500 processing failed (Stripe retries; it is also recorded for Admin → Overview).
 */
export async function POST(req: Request) {
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    console.warn("stripe webhook: STRIPE_WEBHOOK_SECRET is not set");
    return reply(503);
  }
  // Refused before reading when the declared size is too large; otherwise read with the same cap.
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return reply(413);
  const raw = await readCapped(req, MAX_BODY_BYTES);
  if (raw === null) return reply(413);
  const check = verifyStripeSignature(raw, req.headers.get("stripe-signature"));
  if (!check.ok) {
    console.warn(`stripe webhook: signature rejected (${check.reason})`);
    return reply(401);
  }
  let event: BillingEvent | null;
  try {
    event = toBillingEvent(JSON.parse(raw));
  } catch {
    return reply(400);
  }
  if (!event) return reply(400);

  try {
    const res = await handleBillingEvent(event);
    if (res.welcome) {
      const w = res.welcome;
      after(async () => {
        const sent = await sendWelcomeEmail(w);
        // Sent: end the claim's lease. If this task is stopped before getting here, the
        // daily job sends it again after 30 minutes, under the same idempotency key.
        if (sent.ok) await welcomeSent(w.subscriberId).catch(() => {});
        else if (!sent.skipped) {
          // The daily job sends it again (welcome_sent_at is null again).
          console.warn("stripe webhook: welcome email not sent", sent.error);
          await welcomeNotSent(w.subscriberId).catch(() => {});
        }
      });
    }
    if (res.confirm) {
      const c = res.confirm;
      after(async () => {
        const sent = await sendPaidConfirmation(c);
        if (sent.ok) await confirmationSent(c.subscriberId).catch(() => {});
        else if (!sent.skipped) {
          console.warn("stripe webhook: confirmation email not sent", sent.error);
          await confirmationNotSent(c.subscriberId).catch(() => {});
        }
      });
    }
    if (res.cancel) {
      // A free trial this address may not have, or a second running subscription: canceled in
      // Stripe at once (the result is on its flag; if it fails, the daily job tries again).
      const c = res.cancel;
      after(async () => {
        await cancelFlaggedSubscription(c.subscriptionId, c.kind, { timeoutMs: WEBHOOK_STRIPE_TIMEOUT_MS }).catch(() => {});
      });
    }
    return reply(200, res.outcome);
  } catch (e) {
    // Only the event type and the error message (no payload: it holds personal data).
    const type = event.event_type.slice(0, 60);
    console.error(`stripe webhook: ${type} failed`, (e as Error).message);
    await recordOpsEvent("webhook", `${type} failed: ${(e as Error).message}`);
    return reply(500);
  }
}
