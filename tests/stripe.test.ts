/** Stripe's subscription and event shapes as the billing code reads them (no network, no database). */
import { describe, expect, it } from "vitest";
import { snapshotFromStripe, type StripeSubscription } from "@/lib/billing/stripe";
import { toBillingEvent } from "@/lib/billing/stripe-events";
import { billingFromSubscription } from "@/lib/billing/subscriptions";

const T = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const prices = { monthly: "price_monthly000001", quarterly: "price_quarterly00001" };

function stripeSub(over: Partial<StripeSubscription> = {}): StripeSubscription {
  return {
    id: "sub_1QabcDEF",
    object: "subscription",
    status: "trialing",
    customer: "cus_QabcDEF1",
    metadata: { ref: "r".repeat(32) },
    items: { data: [{ price: { id: prices.quarterly, recurring: { interval: "month", interval_count: 3 } }, current_period_start: T("2026-12-20T10:00:00Z"), current_period_end: T("2027-01-03T10:00:00Z") }] },
    trial_start: T("2026-12-20T10:00:00Z"),
    trial_end: T("2027-01-03T10:00:00Z"),
    cancel_at: null,
    cancel_at_period_end: false,
    canceled_at: null,
    ended_at: null,
    ...over,
  };
}

describe("snapshotFromStripe", () => {
  it("a trial: status, customer, reference, plan, period and trial dates", () => {
    const s = snapshotFromStripe(stripeSub());
    expect(s).toEqual({
      id: "sub_1QabcDEF",
      status: "trialing",
      customer_id: "cus_QabcDEF1",
      custom_data: { ref: "r".repeat(32) },
      billing_cycle: { interval: "month", frequency: 3 },
      current_billing_period: { starts_at: "2026-12-20T10:00:00.000Z", ends_at: "2027-01-03T10:00:00.000Z" },
      next_billed_at: "2027-01-03T10:00:00.000Z",
      canceled_at: null,
      scheduled_change: null,
      items: [{ price: { id: prices.quarterly }, trial_dates: { starts_at: "2026-12-20T10:00:00.000Z", ends_at: "2027-01-03T10:00:00.000Z" } }],
    });
    expect(billingFromSubscription(s, prices)).toEqual({
      status: "trialing", planInterval: "quarter", trialEndsAt: "2027-01-03T10:00:00.000Z", currentPeriodEnd: "2027-01-03T10:00:00.000Z", canceledAt: null, cancelAt: null,
    });
  });

  it("a cancel at the period's end is a scheduled cancel, not an ended plan", () => {
    const s = snapshotFromStripe(stripeSub({ status: "active", cancel_at_period_end: true, canceled_at: T("2026-12-21T09:00:00Z") }));
    expect(s.canceled_at).toBeNull();
    expect(s.scheduled_change).toEqual({ action: "cancel", effective_at: "2027-01-03T10:00:00.000Z" });
    expect(billingFromSubscription(s, prices)).toMatchObject({ status: "active", cancelAt: "2027-01-03T10:00:00.000Z", canceledAt: null });
    // cancel_at (a date set in the portal or the dashboard) works the same way.
    expect(snapshotFromStripe(stripeSub({ status: "active", cancel_at: T("2027-01-02T00:00:00Z") })).scheduled_change).toEqual({ action: "cancel", effective_at: "2027-01-02T00:00:00.000Z" });
  });

  it("an ended plan: canceled at its end, nothing scheduled or due", () => {
    const s = snapshotFromStripe(stripeSub({ status: "canceled", canceled_at: T("2026-12-21T09:00:00Z"), ended_at: T("2027-01-03T10:00:00Z"), cancel_at: T("2027-01-03T10:00:00Z") }));
    expect(s).toMatchObject({ status: "canceled", canceled_at: "2027-01-03T10:00:00.000Z", scheduled_change: null, next_billed_at: null });
  });

  it("statuses: unpaid counts as past due; a first payment never made is left for the billing code to ignore", () => {
    expect(snapshotFromStripe(stripeSub({ status: "unpaid" })).status).toBe("past_due");
    expect(billingFromSubscription(snapshotFromStripe(stripeSub({ status: "incomplete" })), prices).status).toBe("none");
    expect(billingFromSubscription(snapshotFromStripe(stripeSub({ status: "incomplete_expired" })), prices).status).toBe("none");
    expect(snapshotFromStripe(stripeSub({ status: "paused" })).status).toBe("paused");
  });

  it("reads the period from older API versions too, and an expanded customer", () => {
    const old = stripeSub({ items: { data: [{ price: { id: prices.monthly, recurring: { interval: "month", interval_count: 1 } } }] }, current_period_start: T("2026-12-01T00:00:00Z"), current_period_end: T("2027-01-01T00:00:00Z"), customer: { id: "cus_QabcDEF2" } });
    const s = snapshotFromStripe(old);
    expect(s.current_billing_period).toEqual({ starts_at: "2026-12-01T00:00:00.000Z", ends_at: "2027-01-01T00:00:00.000Z" });
    expect(s.customer_id).toBe("cus_QabcDEF2");
    expect(billingFromSubscription(s, prices).planInterval).toBe("month");
  });

  it("no metadata means no reference", () => {
    expect(snapshotFromStripe(stripeSub({ metadata: {} })).custom_data).toBeNull();
  });
});

describe("toBillingEvent", () => {
  const created = T("2026-12-20T10:00:05Z");

  it("maps subscription events, with the subscription as a snapshot", () => {
    for (const [type, mapped] of [
      ["customer.subscription.created", "subscription.created"],
      ["customer.subscription.updated", "subscription.updated"],
      ["customer.subscription.deleted", "subscription.canceled"],
      ["customer.subscription.paused", "subscription.updated"],
      ["customer.subscription.resumed", "subscription.updated"],
    ]) {
      const e = toBillingEvent({ id: "evt_1", type, created, data: { object: stripeSub() as unknown as Record<string, unknown> } })!;
      expect(e).toMatchObject({ event_id: "evt_1", event_type: mapped, occurred_at: "2026-12-20T10:00:05.000Z" });
      expect(e.data).toEqual(snapshotFromStripe(stripeSub()));
    }
  });

  it("a completed checkout carries its subscription and reference", () => {
    const e = toBillingEvent({ id: "evt_2", type: "checkout.session.completed", created, data: { object: { object: "checkout.session", subscription: "sub_1QabcDEF", metadata: { ref: "r".repeat(32) } } } });
    expect(e).toEqual({ event_id: "evt_2", event_type: "checkout.completed", occurred_at: "2026-12-20T10:00:05.000Z", data: { subscription_id: "sub_1QabcDEF", custom_data: { ref: "r".repeat(32) } } });
  });

  it("a paid invoice is a payment of its subscription; a trial's $0 invoice is not", () => {
    const inv = (o: Record<string, unknown>) => toBillingEvent({ id: "evt_5", type: "invoice.paid", created, data: { object: { object: "invoice", ...o } } });
    expect(inv({ amount_paid: 999, parent: { subscription_details: { subscription: "sub_1QabcDEF" } } }))
      .toEqual({ event_id: "evt_5", event_type: "payment.succeeded", occurred_at: "2026-12-20T10:00:05.000Z", data: { subscription_id: "sub_1QabcDEF" } });
    // The checkout reference copied onto the invoice comes along (a payment can arrive before its plan is linked).
    expect(inv({ amount_paid: 999, parent: { subscription_details: { subscription: "sub_1QabcDEF", metadata: { ref: "r-123" } } } })?.data)
      .toEqual({ subscription_id: "sub_1QabcDEF", custom_data: { ref: "r-123" } });
    // Older API versions put the subscription on the invoice itself.
    expect(inv({ amount_paid: 1999, subscription: "sub_1QabcDEF" })?.event_type).toBe("payment.succeeded");
    expect(inv({ amount_paid: 0, parent: { subscription_details: { subscription: "sub_1QabcDEF" } } })?.event_type).toBe("invoice.paid");
    expect(inv({ amount_paid: 500 })?.event_type).toBe("invoice.paid");
  });

  it("anything else keeps its type with no data; a subscription event without a subscription carries none", () => {
    expect(toBillingEvent({ id: "evt_3", type: "invoice.paid", created, data: { object: { object: "invoice", customer_email: "a@example.org" } } }))
      .toEqual({ event_id: "evt_3", event_type: "invoice.paid", occurred_at: "2026-12-20T10:00:05.000Z", data: {} });
    expect(toBillingEvent({ id: "evt_4", type: "customer.subscription.updated", created, data: { object: { object: "customer" } } })?.data).toEqual({});
  });

  it("refuses what isn't an event", () => {
    expect(toBillingEvent({})).toBeNull();
    expect(toBillingEvent({ id: 5, type: "x" })).toBeNull();
  });
});
