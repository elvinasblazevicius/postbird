/**
 * First payments and "paid or not" on ended plans (src/lib/billing/payment-events.ts), recorded by the Stripe
 * webhook path: what the admin's paid-plan figures are counted from. Runs only with TEST_DATABASE_URL pointing
 * at a THROWAWAY database (tables are emptied).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("payment events (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let payments: typeof import("@/lib/billing/payment-events");
  let billing: typeof import("@/lib/billing/subscriptions");
  let seq = 0;
  const SUB = (n: number) => `sub_01hv8x29kz0t586xy6zn1a7${String(n).padStart(3, "0")}`;
  const events = async () => (await sql`select type, props from events where type in ('first_payment', 'subscription_canceled', 'trial_started') order by id`) as { type: string; props: Record<string, unknown> }[];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.ANALYTICS_SALT = "test-analytics-salt-0123456789";
    ({ sql } = await import("@/lib/db"));
    payments = await import("@/lib/billing/payment-events");
    billing = await import("@/lib/billing/subscriptions");
  });
  beforeEach(async () => {
    await sql.unsafe("truncate subscribers, paddle_checkouts, paddle_events, events, billing_flags, trial_markers, ops_events restart identity cascade");
  });
  afterAll(async () => { await sql?.end?.(); });

  it("records a first payment without the subscription's id, and finds it again for the same subscription only", async () => {
    await payments.recordFirstPayment(SUB(1), "month");
    const [e] = await events();
    expect(e).toMatchObject({ type: "first_payment", props: { plan: "month" } });
    expect(e.props.sub).toBe(payments.subscriptionKey(SUB(1)));
    expect(JSON.stringify(e.props)).not.toContain(SUB(1));
    expect(await payments.wasPaid(SUB(1), "past_due")).toBe(true);
    // Recorded once per subscription: a renewal that failed and was then paid adds nothing.
    await payments.recordFirstPayment(SUB(1), "month");
    expect((await sql`select count(*)::int as n from events where type = 'first_payment'`)[0].n).toBe(1);
    expect(await payments.wasPaid(SUB(2), "past_due")).toBe(false);
  });

  it("says whether a plan that ends was ever paid for", async () => {
    // A trial that just ends, and one whose first payment failed (trial → past due → canceled): never paid.
    await payments.recordPlanEnded(SUB(1), "trialing", { plan: "month" });
    await payments.recordPlanEnded(SUB(2), "past_due", { plan: "month" });
    // Paid, then a later payment failed and Stripe canceled it: paid.
    await payments.recordFirstPayment(SUB(3), "quarter");
    await payments.recordPlanEnded(SUB(3), "past_due", { plan: "quarter" });
    // A plan that was already being paid for before first payments were recorded: active just before it ended.
    await payments.recordPlanEnded(SUB(4), "active", { plan: "month", campaign: { utm_source: "fb" } });
    const ended = (await events()).filter((e) => e.type === "subscription_canceled");
    expect(ended.map((e) => e.props.paid)).toEqual([false, false, true, true]);
    expect(ended[3].props).toMatchObject({ plan: "month", campaign: { utm_source: "fb" } });
  });

  it("never throws, and still records the ending when it can't tell whether it was paid", async () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await sql.unsafe("alter table events rename to events_hidden");
      await expect(payments.recordFirstPayment(SUB(1), "month")).resolves.toBe(false);
      await expect(payments.recordPlanEnded(SUB(1), "past_due", {})).resolves.toBeUndefined();
    } finally {
      await sql.unsafe("alter table if exists events_hidden rename to events");
      spy.mockRestore();
    }
    expect(await events()).toEqual([]);
  });

  describe("through Stripe's webhook events", () => {
    const TRIAL_END = new Date(Date.now() + 13 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const event = (sub: string, status: string, over: Record<string, unknown> = {}) => ({
      event_id: `evt_pay_${++seq}`, event_type: "subscription.updated", occurred_at: new Date(Date.now() + seq * 1000).toISOString(), notification_id: `ntf_pay_${seq}`,
      data: {
        id: sub, status, customer_id: null, custom_data: null, billing_cycle: { interval: "month", frequency: 1 },
        current_billing_period: { starts_at: new Date().toISOString(), ends_at: TRIAL_END }, next_billed_at: TRIAL_END, canceled_at: status === "canceled" ? new Date().toISOString() : null,
        scheduled_change: null, items: [{ price: { id: "pri_test" }, trial_dates: { starts_at: new Date().toISOString(), ends_at: TRIAL_END } }], ...over,
      },
    });
    /** A confirmed subscriber already linked to a subscription in its free trial. */
    const trialing = async (n: number) => {
      await sql`
        insert into subscribers (email, status, wants_alerts, billing_status, plan, plan_interval, paddle_subscription_id, trial_ends_at, unsubscribe_token, confirmed_at, welcome_sent_at, billing_event_at)
        values (${`payer${n}@example.org`}, 'confirmed', true, 'trialing', 'premium', 'month', ${SUB(n)}, ${TRIAL_END}, ${`unsub-token-pay-${String(n).padStart(8, "0")}`}, now(), now(), now() - interval '1 hour')`;
      return SUB(n);
    };
    const apply = async (sub: string, status: string) => {
      const r = await billing.handleBillingEvent(event(sub, status) as never);
      expect(r.outcome).toBe("applied");
    };
    /** Stripe's invoice.paid with money (the webhook turns it into "payment.succeeded"). */
    const pay = async (sub: string) => {
      const r = await billing.handleBillingEvent({ event_id: `evt_pay_${++seq}`, event_type: "payment.succeeded", occurred_at: new Date(Date.now() + seq * 1000).toISOString(), data: { subscription_id: sub } });
      expect(r.outcome).toBe("applied");
    };

    it("a trial that turns into a paid plan records one first payment, and its later end counts as paid", async () => {
      const sub = await trialing(1);
      // On Stripe the plan turns active when its first invoice is made, before it is paid: nothing counted yet.
      await apply(sub, "active");
      expect(await events()).toEqual([]);
      await pay(sub);
      await apply(sub, "active");
      await pay(sub); // a renewal: not a first payment
      await apply(sub, "past_due");
      await apply(sub, "active");
      await pay(sub); // the failed renewal recovered: still not a first payment
      await apply(sub, "canceled");
      const got = await events();
      expect(got.map((e) => e.type)).toEqual(["first_payment", "subscription_canceled"]);
      expect(got[0].props).toMatchObject({ plan: "month", sub: payments.subscriptionKey(sub) });
      expect(got[1].props).toMatchObject({ plan: "month", paid: true });
    });

    it("a trial whose first payment fails, and a trial that is canceled, end as never paid", async () => {
      const failed = await trialing(2);
      await apply(failed, "past_due");
      await apply(failed, "canceled");
      const quit = await trialing(3);
      await apply(quit, "canceled");
      const got = await events();
      expect(got.map((e) => [e.type, e.props.paid])).toEqual([["subscription_canceled", false], ["subscription_canceled", false]]);
    });
  });
});
