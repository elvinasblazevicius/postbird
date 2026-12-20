/**
 * Test helpers for Stripe: the tests describe subscriptions as SubscriptionSnapshots (the shape the
 * billing code reads) and billing events in the site's own form (BillingEvent); these turn them into
 * what Stripe really sends (a subscription object, a signed webhook event), so every test goes
 * through the same conversion as production (snapshotFromStripe, toBillingEvent).
 */
import { signatureHeader, type StripeSubscription, type SubscriptionSnapshot } from "@/lib/billing/stripe";

const unix = (iso: string | null | undefined): number | null => (iso ? Math.floor(Date.parse(iso) / 1000) : null);

/** Stripe's subscription object for a snapshot (the inverse of snapshotFromStripe). */
export function stripeSubFromSnapshot(s: Partial<SubscriptionSnapshot> & { id: string }): StripeSubscription & Record<string, unknown> {
  const trial = (s.items ?? []).map((i) => i.trial_dates).find(Boolean) ?? null;
  const periodEnd = unix(s.current_billing_period?.ends_at ?? s.next_billed_at ?? null);
  const periodStart = unix(s.current_billing_period?.starts_at ?? null);
  const items = (s.items?.length ? s.items : [{ price: { id: "price_test" } }]).map((i) => ({
    price: {
      id: i.price?.id ?? "price_test",
      recurring: s.billing_cycle ? { interval: s.billing_cycle.interval, interval_count: s.billing_cycle.frequency } : null,
    },
    current_period_start: periodStart,
    current_period_end: periodEnd,
  }));
  const ended = s.status === "canceled";
  return {
    id: s.id,
    object: "subscription",
    status: s.status ?? "active",
    customer: s.customer_id ?? "",
    metadata: (s.custom_data ?? {}) as Record<string, string>,
    items: { data: items },
    trial_start: unix(trial?.starts_at),
    trial_end: unix(trial?.ends_at),
    cancel_at: !ended && s.scheduled_change?.action === "cancel" ? unix(s.scheduled_change.effective_at) : null,
    cancel_at_period_end: false,
    canceled_at: ended ? unix(s.canceled_at ?? null) : null,
    ended_at: ended ? unix(s.canceled_at ?? null) : null,
  };
}

const STRIPE_TYPES: Record<string, string> = {
  "subscription.created": "customer.subscription.created",
  "subscription.updated": "customer.subscription.updated",
  "subscription.activated": "customer.subscription.updated",
  "subscription.trialing": "customer.subscription.updated",
  "subscription.past_due": "customer.subscription.updated",
  "subscription.paused": "customer.subscription.paused",
  "subscription.resumed": "customer.subscription.resumed",
  "subscription.canceled": "customer.subscription.deleted",
};

type SiteEvent = { event_id: string; event_type: string; occurred_at: string; data: Record<string, unknown> };

/** The Stripe event (JSON) for an event in the site's form; checkout.completed becomes checkout.session.completed. */
export function stripeEventJson(e: SiteEvent): string {
  const created = Math.floor(Date.parse(e.occurred_at) / 1000);
  const type = STRIPE_TYPES[e.event_type];
  if (type) {
    return JSON.stringify({ id: e.event_id, object: "event", type, created, data: { object: stripeSubFromSnapshot(e.data as unknown as SubscriptionSnapshot) } });
  }
  if (e.event_type === "checkout.completed" || e.event_type === "transaction.completed") {
    const d = e.data as { subscription_id?: string; custom_data?: unknown };
    return JSON.stringify({ id: e.event_id, object: "event", type: "checkout.session.completed", created, data: { object: { object: "checkout.session", subscription: d.subscription_id ?? null, metadata: d.custom_data ?? {} } } });
  }
  return JSON.stringify({ id: e.event_id, object: "event", type: e.event_type, created, data: { object: e.data } });
}

/**
 * A webhook request as Stripe sends it. `body` is an event in the site's form (an object or its
 * JSON), converted to Stripe's; `t` the signature's timestamp (seconds; default now).
 */
export function stripeWebhookRequest(body: SiteEvent | string, secret: string, t = Math.floor(Date.now() / 1000), url = "http://localhost/api/stripe/webhook"): Request {
  const raw = typeof body === "string" ? (isSiteEvent(body) ? stripeEventJson(JSON.parse(body)) : body) : stripeEventJson(body);
  return new Request(url, { method: "POST", body: raw, headers: { "stripe-signature": signatureHeader(raw, secret, t) } });
}

function isSiteEvent(json: string): boolean {
  try {
    const o = JSON.parse(json);
    return typeof o?.event_id === "string" && typeof o?.event_type === "string";
  } catch {
    return false;
  }
}
