/**
 * One free trial per email address: the returning-customer rule, the checkout
 * page sent to Stripe with or without the trial (fetch is mocked), the other Stripe
 * calls (customer, cancel, billing self-check), and copy and emails that must
 * not promise a trial. No database needed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import siteConfig from "@site-config";
import { CHECK_INBOX, checkoutReply } from "@/lib/billing/checkout-links";
import {
  billingSelfCheck, callTimeoutMs, cancelSubscriptionNow, checkoutSessionParams, CHECKOUT_SESSION_MINUTES, createCheckoutSession, createPortalSession, formEncode, getCustomer,
  USER_STRIPE_CALL_MS, USER_STRIPE_TOTAL_MS, userStripeBudget,
} from "@/lib/billing/stripe";
import { hadTrialBefore, welcomeTrialEnd } from "@/lib/billing/subscriptions";
import { canonicalTrialEmail, trialMarker } from "@/lib/billing/trial-markers";
import { secretFingerprint, sharedSecret } from "@/lib/server-secret";
import { noTrialButton, noTrialLine, ONE_TRIAL_RULE, RENEWING, TAX_LINE, trialButton } from "@/lib/early-access-copy";
import { accountLinkEmail, checkoutLinkEmail, welcomeEmail } from "@/lib/email-templates";

/** A confirmed address that never had a plan. */
const NEVER = { confirmed_at: "2026-09-01T00:00:00Z", paddle_subscription_id: null, billing_status: "none" as const, trial_ends_at: null, canceled_at: null, unconfirmed_trial_sub: null };

describe("returning-customer rule", () => {
  it("an address that never had a Stripe subscription is new", () => {
    expect(hadTrialBefore(NEVER)).toBe(false);
  });

  it("any earlier subscription counts, including a trial canceled before it ended", () => {
    expect(hadTrialBefore({ ...NEVER, paddle_subscription_id: "sub_01hv8x29kz0t586xy6zn1a62ny" })).toBe(true);
    // Trialing, then canceled: each field on its own is enough.
    expect(hadTrialBefore({ ...NEVER, billing_status: "canceled" })).toBe(true);
    expect(hadTrialBefore({ ...NEVER, trial_ends_at: new Date("2026-10-01T00:00:00Z") })).toBe(true);
    expect(hadTrialBefore({ ...NEVER, canceled_at: "2026-10-01T00:00:00Z" })).toBe(true);
    expect(hadTrialBefore({ ...NEVER, paddle_subscription_id: "sub_01hv8x29kz0t586xy6zn1a62ny", billing_status: "canceled", trial_ends_at: "2026-10-01T00:00:00Z", canceled_at: "2026-09-25T00:00:00Z" })).toBe(true);
  });

  it("a plan at an address that was never confirmed doesn't count (its owner never proved it)", () => {
    const unconfirmed = { ...NEVER, confirmed_at: null, paddle_subscription_id: "sub_01hv8x29kz0t586xy6zn1a62ny", billing_status: "canceled" as const, trial_ends_at: "2026-10-01T00:00:00Z", canceled_at: "2026-09-25T00:00:00Z" };
    expect(hadTrialBefore(unconfirmed)).toBe(false);
    // A marker or another form of the address still counts.
    expect(hadTrialBefore(unconfirmed, true)).toBe(true);
  });

  it("a trial canceled because the address wasn't confirmed in time doesn't count, even once confirmed later", () => {
    const sub = "sub_01hv8x29kz0t586xy6zn1a62ny";
    const canceled = { ...NEVER, paddle_subscription_id: sub, billing_status: "canceled" as const, trial_ends_at: "2026-10-01T00:00:00Z", canceled_at: "2026-09-29T00:00:00Z", unconfirmed_trial_sub: sub };
    expect(hadTrialBefore(canceled)).toBe(false);
    // A later subscription at the address counts as usual.
    expect(hadTrialBefore({ ...canceled, paddle_subscription_id: "sub_01hv8x29kz0t586xy6zn1a62nz" })).toBe(true);
    expect(hadTrialBefore(canceled, true)).toBe(true);
  });

  it("an address whose record was deleted after a plan counts through its trial marker", () => {
    expect(hadTrialBefore(NEVER, true)).toBe(true);
    expect(hadTrialBefore(NEVER, false)).toBe(false);
  });
});

describe("trial markers", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("are a keyed one-way code of the canonical address, never the address", () => {
    vi.stubEnv("ANALYTICS_SALT", "salt-one");
    const m = trialMarker("someone@example.org");
    expect(m).toMatch(/^[0-9a-f]{64}$/);
    expect(m).not.toContain("someone");
    expect(trialMarker(" Someone@Example.org ")).toBe(m);
    expect(trialMarker("other@example.org")).not.toBe(m);
    // Another secret gives another code (nobody without it can test an address against the table).
    vi.stubEnv("ANALYTICS_SALT", "salt-two");
    expect(trialMarker("someone@example.org")).not.toBe(m);
  });

  it("are the same for every form of one address (+suffix, Gmail dots, googlemail.com)", () => {
    vi.stubEnv("ANALYTICS_SALT", "salt-one");
    expect(trialMarker("Jane.Doe+jobs@googlemail.com")).toBe(trialMarker("janedoe@gmail.com"));
    expect(trialMarker("someone+x@example.org")).toBe(trialMarker("someone@example.org"));
    expect(trialMarker("some.one@example.org")).not.toBe(trialMarker("someone@example.org"));
  });

  it("use ANALYTICS_SALT, else CRON_SECRET, and never a built-in constant", () => {
    vi.stubEnv("ANALYTICS_SALT", "");
    vi.stubEnv("CRON_SECRET", "");
    expect(sharedSecret()).toBeNull();
    expect(trialMarker("someone@example.org")).toBeNull();
    expect(secretFingerprint()).toBeNull();
    vi.stubEnv("CRON_SECRET", "cron-secret-value");
    expect(sharedSecret()).toBe("cron-secret-value");
    const viaCron = trialMarker("someone@example.org");
    expect(viaCron).toMatch(/^[0-9a-f]{64}$/);
    vi.stubEnv("ANALYTICS_SALT", "salt-value");
    expect(sharedSecret()).toBe("salt-value");
    expect(trialMarker("someone@example.org")).not.toBe(viaCron);
  });

  it("fingerprints tell two secrets apart without revealing them", () => {
    const a = secretFingerprint("secret-a")!;
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(secretFingerprint("secret-a")).toBe(a);
    expect(secretFingerprint("secret-b")).not.toBe(a);
    expect(a).not.toContain("secret");
  });
});

describe("canonical address for the one-trial rule", () => {
  it.each([
    ["Name@Example.org", "name@example.org"],
    [" name+jobs@example.org ", "name@example.org"],
    ["name+a+b@example.org", "name@example.org"],
    ["first.last@example.org", "first.last@example.org"],
    ["First.Last+x@gmail.com", "firstlast@gmail.com"],
    ["f.i.r.s.t@googlemail.com", "first@gmail.com"],
    ["+tag@example.org", "+tag@example.org"],
    ["...@gmail.com", "...@gmail.com"],
    ["name@mail.gmail.com", "name@mail.gmail.com"],
  ])("%s → %s", (input, out) => {
    expect(canonicalTrialEmail(input)).toBe(out);
  });
});

describe("the trial form's reply", () => {
  it("is the same for an address with a running plan and one that had a plan", () => {
    const live = checkoutReply({ ok: true, inbox: true, email: "a@example.org", subscriberId: 1, live: true }, "monthly", null);
    const past = checkoutReply({ ok: true, inbox: true, email: "b@example.org", subscriberId: 2, live: false }, "quarterly", null);
    expect(live).toEqual({ status: "inbox", message: CHECK_INBOX });
    expect(past).toEqual(live);
    expect(CHECK_INBOX).toBe("Check your inbox: we've emailed this address a link to continue.");
    // A new address goes straight to the trial checkout (Stripe's page)…
    expect(checkoutReply({ ok: true, ref: "r".repeat(32), email: "c@example.org", trial: true }, "quarterly", "https://checkout.stripe.com/c/pay/cs_test_1"))
      .toEqual({ status: "ready", message: "", ref: "r".repeat(32), email: "c@example.org", plan: "quarterly", trial: true, url: "https://checkout.stripe.com/c/pay/cs_test_1", confirmFirst: true });
    // …unless that page couldn't be prepared: then an error, never a page without the terms.
    expect(checkoutReply({ ok: true, ref: "r".repeat(32), email: "c@example.org", trial: true }, "quarterly", null)).toMatchObject({ status: "error" });
  });
});

const PRICE = "price_1QhV0vAx6rv18t4tamj848ne";
const REF = "r".repeat(32);
const BASE = { ref: REF, email: "c@example.org", priceId: PRICE, successUrl: "https://x.test/checkout/done", cancelUrl: "https://x.test/checkout/closed" };

describe("Stripe's checkout page, with or without the trial", () => {
  it("a trial checkout: Managed Payments, the card asked for, 14 days free, the reference on the subscription", () => {
    const now = Date.UTC(2026, 11, 20, 10, 0, 0);
    expect(checkoutSessionParams({ ...BASE, trialDays: 14 }, now)).toEqual({
      mode: "subscription",
      managed_payments: { enabled: true },
      line_items: [{ price: PRICE, quantity: 1 }],
      customer_email: "c@example.org",
      client_reference_id: REF,
      metadata: { ref: REF },
      subscription_data: { metadata: { ref: REF }, trial_period_days: 14, trial_settings: { end_behavior: { missing_payment_method: "cancel" } } },
      payment_method_collection: "always",
      success_url: BASE.successUrl,
      cancel_url: BASE.cancelUrl,
      expires_at: now / 1000 + CHECKOUT_SESSION_MINUTES * 60,
    });
  });

  it("someone who has had a trial: the plan is charged straight away (no trial parameters at all)", () => {
    const p = checkoutSessionParams({ ...BASE, trialDays: null });
    expect(p.subscription_data).toEqual({ metadata: { ref: REF } });
    expect(formEncode(p)).not.toContain("trial");
  });

  it("never sends what Managed Payments doesn't accept", () => {
    const body = formEncode(checkoutSessionParams({ ...BASE, trialDays: 14 }));
    for (const banned of ["automatic_tax", "payment_method_types", "customer_update", "tax_id_collection", "invoice_creation", "adaptive_pricing", "shipping"]) {
      expect(body).not.toContain(banned);
    }
  });

  it("form-encodes nested values as Stripe expects", () => {
    expect(formEncode({ a: 1, b: { c: "x y", d: [{ e: true }, { e: false }] }, skip: undefined, none: null })).toBe("a=1&b%5Bc%5D=x%20y&b%5Bd%5D%5B0%5D%5Be%5D=true&b%5Bd%5D%5B1%5D%5Be%5D=false");
  });
});

describe("createCheckoutSession (Stripe API mocked)", () => {
  const calls: { url: string; method: string; auth: string | null; version: string | null; body: Record<string, string> | null }[] = [];
  let respond: (url: string, method: string) => Response;

  beforeEach(() => {
    calls.length = 0;
    process.env.STRIPE_SECRET_KEY = "rk_test_0123456789";
    respond = (url, method) =>
      method === "POST" && url.endsWith("/checkout/sessions")
        ? Response.json({ id: "cs_test_a1", object: "checkout.session", url: "https://checkout.stripe.com/c/pay/cs_test_a1" })
        : Response.json({ error: { code: "resource_missing" } }, { status: 404 });
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(url), method, auth: headers.Authorization ?? null, version: headers["Stripe-Version"] ?? null, body: init?.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : null });
      return respond(String(url), method);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("creates the session with the pinned API version and returns its page", async () => {
    expect(await createCheckoutSession({ ...BASE, trialDays: 14 })).toEqual({ id: "cs_test_a1", url: "https://checkout.stripe.com/c/pay/cs_test_a1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "https://api.stripe.com/v1/checkout/sessions", method: "POST", auth: "Bearer rk_test_0123456789", version: "2026-04-22.dahlia" });
    expect(calls[0].body).toMatchObject({ "managed_payments[enabled]": "true", "line_items[0][price]": PRICE, customer_email: "c@example.org", "subscription_data[metadata][ref]": REF, "subscription_data[trial_period_days]": "14" });
  });

  it("fails (never falls back) without a key, when Stripe refuses, for a bad price id, or without a page", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    await expect(createCheckoutSession({ ...BASE, trialDays: null })).rejects.toThrow(/STRIPE_SECRET_KEY/);
    expect(calls).toHaveLength(0);

    process.env.STRIPE_SECRET_KEY = "rk_test_0123456789";
    respond = () => Response.json({ error: { code: "parameter_invalid_empty", type: "invalid_request_error" } }, { status: 400 });
    const err = await createCheckoutSession({ ...BASE, trialDays: null }).catch((e: Error) => e);
    expect(String(err)).toContain("HTTP 400 (parameter_invalid_empty)");
    expect(String(err)).not.toContain("rk_test");

    await expect(createCheckoutSession({ ...BASE, priceId: "pri_01hv0vax6rv18t4tamj848ne4d", trialDays: null })).rejects.toThrow(/Invalid Stripe price id/);
    respond = () => Response.json({ id: "cs_test_a1", url: null });
    await expect(createCheckoutSession({ ...BASE, trialDays: null })).rejects.toThrow(/no checkout link/);
  });
});

describe("time limits for Stripe calls a visitor waits for (fetch mocked)", () => {
  let signals: AbortSignal[] = [];
  let hang = false;

  beforeEach(() => {
    signals = [];
    hang = false;
    process.env.STRIPE_SECRET_KEY = "rk_test_0123456789";
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      signals.push(init!.signal!);
      // A Stripe that never answers: only the time limit ends the call, as with the real fetch.
      if (hang) return new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
      if (String(url).endsWith("/billing_portal/sessions")) return Response.json({ url: "https://billing.stripe.com/p/session/x" });
      return Response.json({ id: "cs_test_a1", url: "https://checkout.stripe.com/c/pay/cs_test_a1" });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("each call gets the smaller of its own limit and what is left of the shared budget", () => {
    const now = 1_000_000;
    expect(USER_STRIPE_CALL_MS).toBeLessThanOrEqual(3000);
    expect(USER_STRIPE_TOTAL_MS).toBeLessThanOrEqual(7000);
    expect(userStripeBudget(now)).toEqual({ timeoutMs: USER_STRIPE_CALL_MS, deadline: now + USER_STRIPE_TOTAL_MS });
    expect(callTimeoutMs({}, now)).toBe(8000); // the daily job's default
    expect(callTimeoutMs({ timeoutMs: 2500 }, now)).toBe(2500); // the webhook's
    const budget = userStripeBudget(now);
    expect(callTimeoutMs(budget, now)).toBe(USER_STRIPE_CALL_MS);
    expect(callTimeoutMs(budget, now + USER_STRIPE_TOTAL_MS - 1200)).toBe(1200);
    expect(callTimeoutMs(budget, now + USER_STRIPE_TOTAL_MS + 1)).toBe(0);
  });

  it("a spent budget fails at once, without calling Stripe", async () => {
    const spent = { timeoutMs: USER_STRIPE_CALL_MS, deadline: Date.now() - 1 };
    await expect(createCheckoutSession({ ...BASE, trialDays: null }, spent)).rejects.toThrow(/time budget/);
    await expect(createPortalSession("cus_Q1hv6y1jedq4p1", "https://x.test/account", spent)).rejects.toThrow(/time budget/);
    expect(signals).toHaveLength(0);
  });

  it("calls share one budget, and a Stripe that doesn't answer is given up on", async () => {
    const budget = userStripeBudget();
    expect((await createCheckoutSession({ ...BASE, trialDays: 14 }, budget)).url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(await createPortalSession("cus_Q1hv6y1jedq4p1", "https://x.test/account", budget)).toMatch(/^https:\/\/billing\.stripe\.com\//);
    expect(signals).toHaveLength(2);
    expect(signals.every((sig) => sig instanceof AbortSignal && !sig.aborted)).toBe(true);

    hang = true;
    const t0 = Date.now();
    const err = await createCheckoutSession({ ...BASE, trialDays: null }, { timeoutMs: 1000, deadline: Date.now() + 120 }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(Date.now() - t0).toBeLessThan(800); // the budget (120 ms), not the per-call limit (1 s)
    expect(signals.at(-1)!.aborted).toBe(true);
  });
});

describe("copy and emails for someone who has had a trial", () => {
  const [m, q] = siteConfig.premium.plans;

  it("the line and button say the plan starts today, never a trial", () => {
    expect(noTrialLine("monthly")).toBe(`You've had a free trial before, so your plan starts today: ${m.price} a month, ${RENEWING} until you cancel.`);
    expect(noTrialLine("quarterly")).toBe(`You've had a free trial before, so your plan starts today: ${q.price} every ${q.per}, ${RENEWING} until you cancel.`);
    expect(noTrialLine()).not.toMatch(/\$0|trial ends|trial lasts/);
    expect(noTrialButton).not.toMatch(/trial/i);
    expect(trialButton).toMatch(/free for \d+ days/);
    expect(ONE_TRIAL_RULE).toBe("One free trial per email address, counting forms like name+tag@ and dotted Gmail addresses as the same address. If you've had a trial before, your plan starts and is charged straight away.");
  });

  it("the welcome mentions a trial only while the subscription is trialing", () => {
    expect(welcomeTrialEnd("trialing", "2026-11-23T10:00:00Z")).toBe("2026-11-23T10:00:00.000Z");
    // An active-from-start plan whose row still remembers an earlier trial.
    expect(welcomeTrialEnd("active", "2026-10-01T10:00:00Z")).toBeNull();
    expect(welcomeTrialEnd("trialing", null)).toBeNull();
    const w = welcomeEmail({ accountUrl: "https://x.test/account?t=a", unsubscribeUrl: "https://x.test/u", trialEndsAt: welcomeTrialEnd("active", "2026-10-01T10:00:00Z"), plan: "Monthly" });
    expect(w.text).not.toMatch(/trial/i);
    expect(w.html).not.toMatch(/trial/i);
    expect(w.text).toContain("renewing automatically until you cancel");
  });

  it("the free weekly email doesn't offer a trial to an address that had a plan", async () => {
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PRICE_MONTHLY", "price_monthly");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PRICE_QUARTERLY", "price_quarterly");
    vi.resetModules();
    try {
      const { weeklyEmail } = await import("@/lib/email-templates");
      const group = { label: "Nurse jobs", url: "https://x.test/jobs?q=nurse", jobs: [], total: 3 };
      const links = { trialUrl: "https://x.test/pricing/trial", accountUrl: "https://x.test/account?t=a", unsubscribeUrl: "https://x.test/u" };
      expect(weeklyEmail({ groups: [group], search: "q=nurse", ...links }).text).toContain(`Start a ${siteConfig.premium.trialDays}-day free trial`);
      const returning = weeklyEmail({ groups: [group], search: "q=nurse", ...links, hadTrial: true });
      expect(returning.text).not.toContain("free trial");
      expect(returning.html).not.toContain("free trial");
      expect(returning.text).toContain("Get Premium: https://x.test/pricing/trial");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("Stripe customer, cancel and self-check calls (Stripe API mocked)", () => {
  const calls: { url: string; method: string; body: Record<string, string> | null }[] = [];
  let respond: (url: string, method: string) => Response;
  const CUS = "cus_Q1hv6y1jedq4p1";
  const SUB = "sub_1Q2hv8x29kz0t586xy";

  beforeEach(() => {
    calls.length = 0;
    process.env.STRIPE_SECRET_KEY = "rk_test_0123456789";
    respond = () => Response.json({ error: { code: "resource_missing" } }, { status: 404 });
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: String(url), method, body: init?.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : null });
      return respond(String(url), method);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("reads a customer by id, and cancels a subscription at once or at the period's end", async () => {
    respond = (url, method) => {
      if (method === "GET" && url.endsWith(`/customers/${CUS}`)) return Response.json({ id: CUS, object: "customer", email: "a@example.org" });
      if (url.endsWith(`/subscriptions/${SUB}`)) return Response.json({ id: SUB, object: "subscription", status: "canceled" });
      return Response.json({ error: { code: "resource_missing" } }, { status: 404 });
    };
    expect(await getCustomer(CUS)).toMatchObject({ email: "a@example.org" });
    await cancelSubscriptionNow(SUB);
    const { cancelSubscription } = await import("@/lib/billing/stripe");
    await cancelSubscription(SUB, "next_billing_period");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET https://api.stripe.com/v1/customers/${CUS}`,
      `DELETE https://api.stripe.com/v1/subscriptions/${SUB}`,
      `POST https://api.stripe.com/v1/subscriptions/${SUB}`,
    ]);
    expect(calls[2].body).toEqual({ cancel_at_period_end: "true" });
    // Anything that isn't a Stripe id never reaches a URL (an email address least of all).
    await expect(getCustomer("a@example.org")).rejects.toThrow(/Invalid Stripe customer id/);
    await expect(cancelSubscriptionNow("sub_x/../../customers")).rejects.toThrow(/Invalid Stripe subscription id/);
    expect(calls).toHaveLength(3);
  });

  it("the billing self-check says OK, or what is missing", async () => {
    const portal = { data: [{ is_default: true, active: true, features: { subscription_cancel: { enabled: true }, payment_method_update: { enabled: true } } }] };
    const good = (url: string) =>
      url.includes("/prices/") ? Response.json({ id: PRICE, active: true, recurring: { interval: "month", interval_count: 1 }, product: { id: "prod_1", tax_code: "txcd_10701401" } })
        : url.includes("/billing_portal/configurations") ? Response.json(portal)
          : Response.json({ data: [] });
    respond = good;
    expect(await billingSelfCheck(PRICE)).toEqual([
      { name: "Price read", ok: true, detail: "The monthly price can be read (tax code txcd_10701401)." },
      { name: "Customer read", ok: true, detail: "Customers can be read." },
      { name: "Customer portal", ok: true, detail: "Customers can cancel and update their payment method." },
    ]);
    expect(calls.map((c) => c.url)).toEqual([
      `https://api.stripe.com/v1/prices/${PRICE}?expand%5B0%5D=product`,
      "https://api.stripe.com/v1/customers?limit=1",
      "https://api.stripe.com/v1/billing_portal/configurations?limit=10&active=true",
    ]);
    expect(calls.some((c) => c.url.includes("@") || c.url.includes("email"))).toBe(false);

    // A product without a tax code can't be sold with Managed Payments.
    respond = (url) => (url.includes("/prices/") ? Response.json({ id: PRICE, active: true, recurring: {}, product: { id: "prod_1", tax_code: null } }) : good(url));
    expect((await billingSelfCheck(PRICE))[0]).toMatchObject({ ok: false, detail: expect.stringContaining("no tax code") });

    // A portal that can't cancel.
    respond = (url) => (url.includes("/billing_portal/") ? Response.json({ data: [{ ...portal.data[0], features: { subscription_cancel: { enabled: false }, payment_method_update: { enabled: true } } }] }) : good(url));
    expect((await billingSelfCheck(PRICE))[2]).toMatchObject({ ok: false, detail: expect.stringContaining("doesn't allow cancelling") });

    respond = (url) => (url.includes("/customers") ? Response.json({ error: { code: "secret_key_required" } }, { status: 403 }) : good(url));
    const missing = await billingSelfCheck(PRICE);
    expect(missing[1]).toMatchObject({ name: "Customer read", ok: false });
    expect(missing[1].detail).toContain('lacks the "Customers: read" permission');

    respond = () => Response.json({ error: { type: "invalid_request_error", code: "api_key_expired" } }, { status: 401 });
    expect((await billingSelfCheck(PRICE)).every((i) => !i.ok && /doesn't accept the key/.test(i.detail))).toBe(true);

    expect((await billingSelfCheck(""))[0]).toMatchObject({ ok: false, detail: "NEXT_PUBLIC_STRIPE_PRICE_MONTHLY is not set." });
    delete process.env.STRIPE_SECRET_KEY;
    expect(await billingSelfCheck(PRICE)).toEqual([{ name: "API key", ok: false, detail: "STRIPE_SECRET_KEY is not set." }]);
  });
});

describe("emails that lead to a checkout or to billing", () => {
  it("the checkout link email has the single-use link and no trial promise", () => {
    const e = checkoutLinkEmail({ continueUrl: "https://x.test/account/continue?token=" + "t".repeat(32), hours: 24 });
    expect(e.subject).toBe(`Continue to ${siteConfig.name} ${siteConfig.premium.name}`);
    expect(e.text).toContain("https://x.test/account/continue?token=");
    expect(e.text).toContain("works once and expires in 24 hours");
    expect(e.text).not.toMatch(/free trial/i);
    expect(e.text).toContain("Nueva Nova LLC");
  });

  it("the account link email is worded for its purpose", () => {
    const links = { accountUrl: "https://x.test/account?t=" + "a".repeat(64), unsubscribeUrl: "https://x.test/u" };
    expect(accountLinkEmail(links).subject).toBe(`Your ${siteConfig.name} sign-in link`);
    const cancel = accountLinkEmail({ ...links, purpose: "cancel" });
    expect(cancel.subject).toBe(`Your link to cancel your ${siteConfig.name} plan`);
    expect(cancel.text).toContain("Cancel plan");
    const already = accountLinkEmail({ ...links, purpose: "already" });
    expect(already.subject).toBe(`You already have ${siteConfig.name} ${siteConfig.premium.name}`);
    expect(already.text).toContain(links.accountUrl);
  });

  it("tax wording is true whichever tax behaviour Stripe's prices use", () => {
    expect(TAX_LINE).toBe("Prices are set in US dollars; Stripe may show and charge the equivalent in your local currency. Depending on where you live, VAT or sales tax is included or added; Stripe shows the exact total before you pay.");
  });
});
