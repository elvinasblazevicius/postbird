/** Paid alerts: Stripe webhook signatures, subscription state mapping, copy and saved-search parsing. No database needed. */
import { describe, expect, it } from "vitest";
import siteConfig from "@site-config";
import { parseSignatureHeader, signPayload, STRIPE_API, verifyStripeSignature } from "@/lib/billing/stripe";
import { planRenewal } from "@/lib/billing/notices";
import { billingFromSubscription, transitionEffects } from "@/lib/billing/subscriptions";
import type { SubscriptionSnapshot } from "@/lib/billing/stripe";
import { planDescription, planOptions, planPriceNumber, trialButton, trialSummary, TRIAL_TERMS } from "@/lib/early-access-copy";
import { normalizeSearch } from "@/lib/saved-searches";

const SECRET = "whsec_test_0123456789abcdefghijklmnopqrstuv";
const BODY = '{"id":"evt_01","object":"event","type":"customer.subscription.created","created":1762682400,"data":{"object":{"id":"sub_x"}}}';
const NOW = 1_762_682_400;
const header = (t: number, body = BODY, secret = SECRET) => `t=${t},v1=${signPayload(body, t, secret)}`;

describe("Stripe webhook signature", () => {
  it("accepts a valid signature", () => {
    expect(verifyStripeSignature(BODY, header(NOW), SECRET, NOW)).toEqual({ ok: true });
    expect(verifyStripeSignature(BODY, header(NOW - 30), SECRET, NOW)).toEqual({ ok: true });
    // Stripe's own libraries allow 5 minutes.
    expect(verifyStripeSignature(BODY, header(NOW - 290), SECRET, NOW)).toEqual({ ok: true });
  });

  it("rejects a tampered body or a signature made with another secret", () => {
    expect(verifyStripeSignature(BODY.replace("sub_x", "sub_y"), header(NOW), SECRET, NOW)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyStripeSignature(BODY, header(NOW, BODY, "other-secret"), SECRET, NOW)).toEqual({ ok: false, reason: "mismatch" });
    // Changing the timestamp in the header breaks the signature too.
    const h = header(NOW).replace(`t=${NOW}`, `t=${NOW - 1}`);
    expect(verifyStripeSignature(BODY, h, SECRET, NOW)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("rejects old (replayed) and far-future timestamps", () => {
    expect(verifyStripeSignature(BODY, header(NOW - 3600), SECRET, NOW)).toEqual({ ok: false, reason: "expired" });
    expect(verifyStripeSignature(BODY, header(NOW + 3600), SECRET, NOW)).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects missing or malformed headers and a missing secret", () => {
    expect(verifyStripeSignature(BODY, null, SECRET, NOW).ok).toBe(false);
    expect(verifyStripeSignature(BODY, "garbage", SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyStripeSignature(BODY, `t=${NOW},v1=xyz`, SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
    // Only the older v0 scheme: not accepted.
    expect(verifyStripeSignature(BODY, `t=${NOW},v0=${signPayload(BODY, NOW, SECRET)}`, SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyStripeSignature(BODY, header(NOW), "", NOW)).toEqual({ ok: false, reason: "missing" });
  });

  it("accepts any of several v1 values (secret rolling)", () => {
    const good = signPayload(BODY, NOW, SECRET);
    const h = `t=${NOW},v1=${"0".repeat(64)},v1=${good},v0=${"1".repeat(64)}`;
    expect(parseSignatureHeader(h)?.v1).toHaveLength(2);
    expect(verifyStripeSignature(BODY, h, SECRET, NOW)).toEqual({ ok: true });
  });

  it("calls Stripe's API", () => {
    expect(STRIPE_API).toBe("https://api.stripe.com/v1");
  });
});

const prices = { monthly: "pri_monthly000000000000000000", quarterly: "pri_quarterly0000000000000000" };

function sub(over: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    id: "sub_01hv8x29kz0t586xy6zn1a62ny",
    status: "trialing",
    customer_id: "cus_01hv6y1jedq4p1n0yqn5ba3ky4",
    custom_data: { ref: "abc" },
    billing_cycle: { interval: "month", frequency: 3 },
    current_billing_period: { starts_at: "2026-11-09T10:00:00Z", ends_at: "2026-11-23T10:00:00Z" },
    next_billed_at: "2026-11-23T10:00:00Z",
    canceled_at: null,
    scheduled_change: null,
    items: [{ price: { id: prices.quarterly }, trial_dates: { starts_at: "2026-11-09T10:00:00Z", ends_at: "2026-11-23T10:00:00Z" } }],
    ...over,
  };
}

describe("subscription state", () => {
  it("maps a trialing subscription", () => {
    expect(billingFromSubscription(sub(), prices)).toEqual({
      status: "trialing", planInterval: "quarter", trialEndsAt: "2026-11-23T10:00:00Z",
      currentPeriodEnd: "2026-11-23T10:00:00Z", canceledAt: null, cancelAt: null,
    });
  });

  it("recognises the plan by price id, else by billing cycle", () => {
    expect(billingFromSubscription(sub({ items: [{ price: { id: prices.monthly } }] }), prices).planInterval).toBe("month");
    expect(billingFromSubscription(sub({ items: [], billing_cycle: { interval: "month", frequency: 1 } }), prices).planInterval).toBe("month");
    expect(billingFromSubscription(sub({ items: [], billing_cycle: { interval: "year", frequency: 1 } }), prices).planInterval).toBeNull();
  });

  it("records a cancellation scheduled for the end of the trial", () => {
    const b = billingFromSubscription(sub({ scheduled_change: { action: "cancel", effective_at: "2026-11-23T10:00:00Z" } }), prices);
    expect(b.status).toBe("trialing");
    expect(b.cancelAt).toBe("2026-11-23T10:00:00Z");
  });

  it("maps active, past_due, paused and canceled; unknown statuses become 'none'", () => {
    const active = billingFromSubscription(sub({ status: "active", items: [{ price: { id: prices.quarterly } }], current_billing_period: { starts_at: "2026-11-23T10:00:00Z", ends_at: "2027-02-23T10:00:00Z" } }), prices);
    expect(active).toMatchObject({ status: "active", currentPeriodEnd: "2027-02-23T10:00:00Z", trialEndsAt: null });
    expect(billingFromSubscription(sub({ status: "past_due" }), prices).status).toBe("past_due");
    expect(billingFromSubscription(sub({ status: "paused" }), prices).status).toBe("paused");
    const canceled = billingFromSubscription(sub({ status: "canceled", canceled_at: "2026-11-20T00:00:00Z", current_billing_period: null, next_billed_at: null }), prices);
    expect(canceled).toMatchObject({ status: "canceled", canceledAt: "2026-11-20T00:00:00Z", currentPeriodEnd: null });
    expect(billingFromSubscription(sub({ status: "something_new" }), prices).status).toBe("none");
  });

  it("starts the trial, sends the welcome and counts a cancellation exactly once", () => {
    const fresh = { subscriptionId: null, status: "none" as const, welcomeSent: false };
    expect(transitionEffects(fresh, { subscriptionId: "sub_a", status: "trialing", confirmed: true }))
      .toEqual({ trialStarted: true, canceled: false, firstPayment: false, sendWelcome: true, askConfirm: false });
    // The same trial again (subscription.trialing after subscription.created).
    expect(transitionEffects({ subscriptionId: "sub_a", status: "trialing", welcomeSent: true }, { subscriptionId: "sub_a", status: "trialing", confirmed: true }))
      .toEqual({ trialStarted: false, canceled: false, firstPayment: false, sendWelcome: false, askConfirm: false });
    // Trial converts to paying: no new trial, no second welcome, the first payment.
    expect(transitionEffects({ subscriptionId: "sub_a", status: "trialing", welcomeSent: true }, { subscriptionId: "sub_a", status: "active", confirmed: true }))
      .toEqual({ trialStarted: false, canceled: false, firstPayment: true, sendWelcome: false, askConfirm: false });
    // Renewals and a recovered payment are not first payments; a plan paid at checkout (no trial) is.
    expect(transitionEffects({ subscriptionId: "sub_a", status: "active", welcomeSent: true }, { subscriptionId: "sub_a", status: "active", confirmed: true }).firstPayment).toBe(false);
    // A failed first charge that is then paid is a first payment; a recovered renewal is too here, and is dropped by recordFirstPayment (once per subscription).
    expect(transitionEffects({ subscriptionId: "sub_a", status: "past_due", welcomeSent: true }, { subscriptionId: "sub_a", status: "active", confirmed: true }).firstPayment).toBe(true);
    expect(transitionEffects(fresh, { subscriptionId: "sub_a", status: "active", confirmed: true }).firstPayment).toBe(true);
    expect(transitionEffects({ subscriptionId: "sub_a", status: "active", welcomeSent: true }, { subscriptionId: "sub_a", status: "canceled", confirmed: true }).canceled).toBe(true);
    expect(transitionEffects({ subscriptionId: "sub_a", status: "canceled", welcomeSent: true }, { subscriptionId: "sub_a", status: "canceled", confirmed: true }).canceled).toBe(false);
    // Past due or paused don't trigger a welcome.
    expect(transitionEffects(fresh, { subscriptionId: "sub_a", status: "past_due", confirmed: true }).sendWelcome).toBe(false);
  });

  it("an address that isn't confirmed gets a confirmation link instead of the welcome, once per subscription", () => {
    const fresh = { subscriptionId: null, status: "none" as const, welcomeSent: false };
    expect(transitionEffects(fresh, { subscriptionId: "sub_a", status: "trialing", confirmed: false }))
      .toEqual({ trialStarted: true, canceled: false, firstPayment: false, sendWelcome: false, askConfirm: true });
    // Later events for the same subscription don't ask again.
    expect(transitionEffects({ subscriptionId: "sub_a", status: "trialing", welcomeSent: false }, { subscriptionId: "sub_a", status: "active", confirmed: false }).askConfirm).toBe(false);
    // A canceled subscription asks nothing.
    expect(transitionEffects(fresh, { subscriptionId: "sub_a", status: "canceled", confirmed: false }).askConfirm).toBe(false);
  });

  it("describes what happens next with a running plan, in plain words", () => {
    const base = { plan_interval: "quarter" as const, trial_ends_at: "2026-11-23T10:00:00Z", current_period_end: "2027-02-23T10:00:00Z", cancel_at: null };
    expect(planRenewal({ ...base, billing_status: "none" })).toBeNull();
    expect(planRenewal({ ...base, billing_status: "canceled" })).toBeNull();
    // A plan given for free: never "still charging", nothing to cancel.
    expect(planRenewal({ ...base, billing_status: "active", plan_gift: true })).toEqual({ sentence: "Your daily alerts are free: nothing is charged, now or later.", chargesAhead: false, canCancel: false });
    expect(planRenewal({ ...base, billing_status: "trialing" })).toEqual({
      sentence: `Your plan is still active: your free trial ends on 23 Nov 2026, and then your first payment of ${siteConfig.premium.plans[1].price} is taken.`,
      chargesAhead: true, canCancel: true,
    });
    expect(planRenewal({ ...base, billing_status: "active", plan_interval: "month" })?.sentence)
      .toBe(`Your plan is still active and renews on 23 Feb 2027 for ${siteConfig.premium.plans[0].price}.`);
    expect(planRenewal({ ...base, billing_status: "active", cancel_at: "2027-02-23T10:00:00Z" })).toMatchObject({ chargesAhead: false, canCancel: false });
    expect(planRenewal({ ...base, billing_status: "paused" })).toMatchObject({ chargesAhead: false, canCancel: true });
  });
});

describe("paid-alert copy", () => {
  const [m, q] = siteConfig.premium.plans;

  it("builds the trial button, summary line and terms from site.config.ts", () => {
    expect(trialButton).toBe(`Try ${siteConfig.premium.name} free for ${siteConfig.premium.trialDays} days`);
    expect(trialSummary()).toBe(`$0 today · ${siteConfig.premium.trialDays}-day free trial · then ${q.price} every ${q.per} (tax may apply) until you cancel`);
    expect(trialSummary("monthly", "23 November 2026")).toBe(`$0 today · trial ends 23 November 2026 · then ${m.price} every month (tax may apply) until you cancel`);
    expect(trialSummary()).not.toMatch(/\$\d+\.\d\d\/3 months/);
    // The renewal, the card and how not to pay stay in view (never folded into "Details").
    expect(TRIAL_TERMS).toBe("Card required. Your plan renews automatically until you cancel. Cancel any time before the trial ends and you pay nothing.");
  });

  it("offers the 3-month plan first, with its monthly equivalent", () => {
    const opts = planOptions();
    expect(opts.map((o) => o.value)).toEqual(["quarterly", "monthly"]);
    expect(opts[0].perMonth).toContain("a month");
    expect(opts[0].best).toBe(true);
    expect(planDescription("month")).toContain(m.price);
    expect(planDescription("quarter")).toContain(q.price);
    expect(planPriceNumber("month")).toBe(Number(m.price.replace("$", "")));
  });
});

describe("saved searches", () => {
  it("keeps only valid filters in a fixed order", () => {
    expect(normalizeSearch("remote=1&q=data+analyst&bogus=1&page=3&sort=deadline&posted=7")).toBe("q=data+analyst&remote=1");
    expect(normalizeSearch("")).toBe("");
  });

  it("accepts a pasted /jobs link and rejects other links", () => {
    expect(normalizeSearch("https://postbird.nuevanova.com/jobs?category=health&q=nurse")).toBe("q=nurse&category=health");
    expect(normalizeSearch("/jobs")).toBe("");
    expect(normalizeSearch("https://example.com/about?q=x")).toBeNull();
    expect(normalizeSearch("q=<script>")).toBeNull();
  });
});

describe("the email about a free plan given by the owner", () => {
  it("says it's free with no card, gives the account link, and never mentions a charge", async () => {
    const { accountLinkEmail } = await import("@/lib/email-templates");
    const m = accountLinkEmail({ accountUrl: "https://example.org/account?t=abc", unsubscribeUrl: "https://example.org/u", purpose: "gift" });
    expect(m.subject).toMatch(/given free Premium/i);
    expect(m.text).toContain("Nothing is charged, now or later, and no card is needed.");
    expect(m.text).toContain("https://example.org/account?t=abc");
    expect(m.html).toContain("Set up my searches");
    expect(`${m.text} ${m.html}`).not.toMatch(/\$\d|renew|trial|refund/i);
  });
});
