/** Stripe's webhook events as the billing code applies them (no database, no network: unit-tested). */
import { snapshotFromStripe, type StripeSubscription } from "@/lib/billing/stripe";
import type { BillingEvent } from "@/lib/billing/subscriptions";

/** The parts of Stripe's event this route reads. */
export type StripeEvent = { id?: unknown; type?: unknown; created?: unknown; data?: { object?: Record<string, unknown> } };

const SUBSCRIPTION_TYPES: Record<string, string> = {
  "customer.subscription.created": "subscription.created",
  "customer.subscription.updated": "subscription.updated",
  "customer.subscription.deleted": "subscription.canceled",
  "customer.subscription.paused": "subscription.updated",
  "customer.subscription.resumed": "subscription.updated",
};

/**
 * Stripe's event as the billing code applies it (BillingEvent in src/lib/billing/subscriptions.ts):
 * a subscription event carries its subscription as a snapshot; checkout.session.completed carries
 * the subscription id and the checkout reference; anything else keeps its type and is recorded
 * and ignored. Pure, so it is unit-tested. Null for something that isn't a Stripe event.
 */
export function toBillingEvent(e: StripeEvent): BillingEvent | null {
  if (typeof e?.id !== "string" || typeof e.type !== "string") return null;
  const created = typeof e.created === "number" && e.created > 0 ? new Date(e.created * 1000).toISOString() : new Date().toISOString();
  const obj = e.data?.object ?? {};
  const mapped = SUBSCRIPTION_TYPES[e.type];
  if (mapped) {
    if (obj.object !== "subscription" || typeof obj.id !== "string") return { event_id: e.id, event_type: e.type, occurred_at: created, data: {} };
    return { event_id: e.id, event_type: mapped, occurred_at: created, data: snapshotFromStripe(obj as unknown as StripeSubscription) as unknown as Record<string, unknown> };
  }
  if (e.type === "invoice.paid") {
    // The subscription is under parent.subscription_details since 2025-03-31.basil (before: invoice.subscription).
    const parent = (obj.parent as { subscription_details?: { subscription?: unknown } } | null)?.subscription_details?.subscription;
    const raw = parent ?? obj.subscription;
    const sub = typeof raw === "string" ? raw : (raw as { id?: string } | null)?.id ?? null;
    const amount = typeof obj.amount_paid === "number" ? obj.amount_paid : 0;
    // A trial's first invoice is for nothing: only money counts as a payment.
    if (sub && amount > 0) return { event_id: e.id, event_type: "payment.succeeded", occurred_at: created, data: { subscription_id: sub } };
    return { event_id: e.id, event_type: e.type, occurred_at: created, data: {} };
  }
  if (e.type === "checkout.session.completed") {
    const sub = typeof obj.subscription === "string" ? obj.subscription : (obj.subscription as { id?: string } | null)?.id ?? null;
    return { event_id: e.id, event_type: "checkout.completed", occurred_at: created, data: { subscription_id: sub, custom_data: obj.metadata ?? null } };
  }
  return { event_id: e.id, event_type: e.type, occurred_at: created, data: {} };
}

