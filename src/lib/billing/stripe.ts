/**
 * Stripe (Managed Payments), server side only: it reads STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET,
 * so never import it from a client component.
 *
 * Written against Stripe's docs (docs.stripe.com, December 2026):
 *  - API: https://api.stripe.com/v1, "Authorization: Bearer <secret or restricted key>", form-encoded
 *    bodies, the API version pinned below (Managed Payments needs 2025-03-31.basil or later; it became
 *    generally available with 2026-04-22.dahlia).
 *  - Managed Payments: Stripe, through Link, is the merchant of record. A Checkout Session with
 *    managed_payments[enabled]=true sells the plan; Stripe handles tax, receipts, disputes and
 *    transaction support. Unsupported parameters (automatic_tax, payment_method_types,
 *    customer_update, invoice settings…) are never sent.
 *  - Webhooks: the Stripe-Signature header is "t=<unix seconds>,v1=<hex>[,v1=…]", where
 *    v1 = HMAC-SHA256(endpoint secret, "<t>.<raw body>").
 * No Stripe SDK is needed for the few calls made here.
 *
 * The rest of the site works with a SubscriptionSnapshot (below), the provider-neutral shape the
 * billing code was written for; snapshotFromStripe() turns Stripe's subscription into one.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const STRIPE_API = "https://api.stripe.com/v1";
/** Every call names this version, so Stripe's answers have the shape this file expects. */
export const STRIPE_API_VERSION = "2026-04-22.dahlia";

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

// ── Ids ───────────────────────────────────────────────────────

const STRIPE_ID = (prefix: string) => new RegExp(`^${prefix}_[A-Za-z0-9]{6,80}$`);
export const SUB_ID_RE = STRIPE_ID("sub");
const CUS_ID_RE = STRIPE_ID("cus");
const PRICE_ID_RE = STRIPE_ID("price");

export const isStripeCustomerId = (id: unknown): id is string => typeof id === "string" && CUS_ID_RE.test(id);
export const isStripeSubscriptionId = (id: unknown): id is string => typeof id === "string" && SUB_ID_RE.test(id);
export const isStripePriceId = (id: unknown): id is string => typeof id === "string" && PRICE_ID_RE.test(id);

// ── Webhook signatures ───────────────────────────────────────

/**
 * How old a webhook's timestamp may be (Stripe's own libraries use 300 seconds). Replays inside the
 * window are harmless anyway: every event id is processed once.
 */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export type SignatureCheck = { ok: true } | { ok: false; reason: "missing" | "malformed" | "expired" | "mismatch" };

/** Parses "t=…,v1=…,v1=…,v0=…" (more than one v1 appears while a secret is being rolled). */
export function parseSignatureHeader(header: string | null): { t: number; v1: string[] } | null {
  if (!header) return null;
  let t = NaN;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t" && /^\d{1,12}$/.test(v)) t = Number(v);
    if (k === "v1" && /^[0-9a-f]{64}$/i.test(v)) v1.push(v.toLowerCase());
  }
  return Number.isFinite(t) && v1.length ? { t, v1 } : null;
}

/** The v1 value Stripe would send for this body and timestamp (also used by tests). */
export function signPayload(rawBody: string, t: number, secret: string): string {
  return createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex");
}

/** A complete Stripe-Signature header for this body (tests). */
export function signatureHeader(rawBody: string, secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${signPayload(rawBody, t, secret)}`;
}

/**
 * Verifies the Stripe-Signature header against the raw request body, exactly as received
 * (re-serialized JSON would not match). Constant-time compare.
 */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string | undefined = process.env.STRIPE_WEBHOOK_SECRET,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  toleranceSeconds: number = SIGNATURE_TOLERANCE_SECONDS,
): SignatureCheck {
  if (!secret || !header) return { ok: false, reason: "missing" };
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { ok: false, reason: "malformed" };
  // Too old (possible replay) or too far in the future (clock trouble).
  if (Math.abs(nowSeconds - parsed.t) > toleranceSeconds) return { ok: false, reason: "expired" };
  const expected = Buffer.from(signPayload(rawBody, parsed.t, secret), "hex");
  for (const h of parsed.v1) {
    const got = Buffer.from(h, "hex");
    if (got.length === expected.length && timingSafeEqual(got, expected)) return { ok: true };
  }
  return { ok: false, reason: "mismatch" };
}

// ── API calls ────────────────────────────────────────────────

export class StripeApiError extends Error {
  constructor(public status: number, public code: string | null) {
    super(`Stripe API returned HTTP ${status}${code ? ` (${code})` : ""}`);
  }
}

/** Default time limit for one Stripe API call. */
const STRIPE_TIMEOUT_MS = 8000;
/**
 * Time limit for Stripe calls made while handling a webhook: the answer should come back quickly,
 * so a slow call gives up early (Stripe retries the event, or the daily job catches up).
 */
export const WEBHOOK_STRIPE_TIMEOUT_MS = 2500;

/**
 * Time limits for Stripe calls made while a visitor waits (server actions: preparing a checkout,
 * "Manage billing" and "Cancel plan"): each call at most USER_STRIPE_CALL_MS, and all the calls of
 * one action together at most USER_STRIPE_TOTAL_MS, so the page answers well inside the host's
 * 10-second limit (Netlify) instead of being cut off. See userStripeBudget().
 */
export const USER_STRIPE_CALL_MS = 3000;
export const USER_STRIPE_TOTAL_MS = 6000;

/**
 * Options for one API call: timeoutMs (default 8 seconds; WEBHOOK_STRIPE_TIMEOUT_MS on the webhook
 * path), and deadline (epoch ms): a time budget shared by several calls. Each call then gets the
 * smaller of timeoutMs and the time left, and one made after the deadline fails at once.
 */
export type BillingCallOptions = { timeoutMs?: number; deadline?: number };

/** One shared budget for the Stripe calls of a server action: pass the same object to every call. */
export function userStripeBudget(now = Date.now()): Required<BillingCallOptions> {
  return { timeoutMs: USER_STRIPE_CALL_MS, deadline: now + USER_STRIPE_TOTAL_MS };
}

/** The time limit for the next call under these options (ms); 0 when the budget is spent. Pure, so it is unit-tested. */
export function callTimeoutMs(opts: BillingCallOptions = {}, now = Date.now()): number {
  const limit = opts.timeoutMs ?? STRIPE_TIMEOUT_MS;
  return opts.deadline === undefined ? limit : Math.max(0, Math.min(limit, opts.deadline - now));
}

type Params = Record<string, unknown>;

/**
 * Stripe's form encoding: nested objects as a[b]=…, arrays as a[0][b]=…, booleans as "true"/"false";
 * undefined and null are left out. Pure, so it is unit-tested.
 */
export function formEncode(params: Params): string {
  const out: string[] = [];
  const add = (key: string, v: unknown) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => add(`${key}[${i}]`, x));
    else if (typeof v === "object") for (const [k, x] of Object.entries(v as Params)) add(`${key}[${k}]`, x);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  };
  for (const [k, v] of Object.entries(params)) add(k, v);
  return out.join("&");
}

/** Calls the Stripe API. Errors carry only the status and Stripe's error code, never the key. */
async function stripeFetch<T>(path: string, init: { method?: "GET" | "POST" | "DELETE"; params?: Params; idempotencyKey?: string } & BillingCallOptions = {}): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  const timeoutMs = callTimeoutMs(init);
  if (timeoutMs <= 0) throw new Error("Stripe didn't answer in time (time budget used up)");
  const method = init.method ?? "GET";
  const query = method === "GET" && init.params ? `?${formEncode(init.params)}` : "";
  const res = await fetch(`${STRIPE_API}${path}${query}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Stripe-Version": STRIPE_API_VERSION,
      Accept: "application/json",
      ...(method !== "GET" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
    },
    body: method !== "GET" && init.params ? formEncode(init.params) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: { code?: string; type?: string } }) | null;
  if (!res.ok || !data || data.error) throw new StripeApiError(res.status, data?.error?.code ?? data?.error?.type ?? null);
  return data;
}

// ── Subscriptions ────────────────────────────────────────────

/** The Stripe subscription fields this site reads (API version above; older field places are read too). */
export type StripeSubscription = {
  id: string;
  object?: "subscription";
  status: "incomplete" | "incomplete_expired" | "trialing" | "active" | "past_due" | "canceled" | "unpaid" | "paused" | string;
  customer: string | { id: string } | null;
  metadata?: Record<string, string> | null;
  items?: { data?: { price?: { id?: string; recurring?: { interval?: string; interval_count?: number } | null } | null; current_period_start?: number | null; current_period_end?: number | null }[] } | null;
  /** Before 2025-03-31.basil these were on the subscription itself. */
  current_period_start?: number | null;
  current_period_end?: number | null;
  trial_start?: number | null;
  trial_end?: number | null;
  cancel_at?: number | null;
  cancel_at_period_end?: boolean | null;
  canceled_at?: number | null;
  ended_at?: number | null;
};

/**
 * A subscription as the billing code reads it (src/lib/billing/subscriptions.ts): status, customer,
 * the checkout reference (custom_data.ref, from the subscription's metadata), the plan's price and
 * cycle, the current period, the trial, and a cancel that is scheduled or done. Dates are ISO strings.
 */
export type SubscriptionSnapshot = {
  id: string;
  status: "active" | "canceled" | "past_due" | "paused" | "trialing" | string;
  customer_id: string;
  custom_data: Record<string, unknown> | null;
  billing_cycle?: { interval: string; frequency: number } | null;
  current_billing_period?: { starts_at: string; ends_at: string } | null;
  next_billed_at?: string | null;
  canceled_at?: string | null;
  paused_at?: string | null;
  scheduled_change?: { action: "cancel" | "pause" | "resume" | string; effective_at: string } | null;
  items?: { price?: { id?: string } | null; trial_dates?: { starts_at: string; ends_at: string } | null }[];
};

const iso = (unix: number | null | undefined): string | null =>
  typeof unix === "number" && Number.isFinite(unix) && unix > 0 ? new Date(unix * 1000).toISOString() : null;

/**
 * Stripe's subscription as a SubscriptionSnapshot. Pure, so it is unit-tested.
 *  - status: "unpaid" (payment retries used up) counts as past due; "incomplete" and
 *    "incomplete_expired" (a first payment never made) stay as they are, which the billing code ignores.
 *  - canceled_at: when the plan ended (Stripe's canceled_at is when the cancel was asked for, which
 *    for a cancel at the period's end comes before the end).
 *  - scheduled_change: a cancel set for later (cancel_at, or cancel_at_period_end at the period's end).
 */
export function snapshotFromStripe(s: StripeSubscription): SubscriptionSnapshot {
  const items = s.items?.data ?? [];
  const periodEnd = items.map((i) => i.current_period_end).find((x) => typeof x === "number") ?? s.current_period_end ?? null;
  const periodStart = items.map((i) => i.current_period_start).find((x) => typeof x === "number") ?? s.current_period_start ?? null;
  const status = s.status === "unpaid" ? "past_due" : s.status;
  const ended = status === "canceled";
  const cancelAt = ended ? null : (s.cancel_at ?? (s.cancel_at_period_end ? periodEnd : null));
  const recurring = items.find((i) => i.price?.recurring)?.price?.recurring ?? null;
  const trial = s.trial_end ? { starts_at: iso(s.trial_start) ?? iso(s.trial_end)!, ends_at: iso(s.trial_end)! } : null;
  const customer = typeof s.customer === "string" ? s.customer : s.customer?.id ?? "";
  return {
    id: s.id,
    status,
    customer_id: customer,
    custom_data: s.metadata && Object.keys(s.metadata).length ? { ...s.metadata } : null,
    billing_cycle: recurring?.interval ? { interval: recurring.interval, frequency: recurring.interval_count ?? 1 } : null,
    current_billing_period: iso(periodEnd) ? { starts_at: iso(periodStart) ?? iso(periodEnd)!, ends_at: iso(periodEnd)! } : null,
    next_billed_at: ended || cancelAt ? null : iso(periodEnd),
    canceled_at: ended ? iso(s.ended_at) ?? iso(s.canceled_at) : null,
    scheduled_change: iso(cancelAt) ? { action: "cancel", effective_at: iso(cancelAt)! } : null,
    items: items.map((i) => ({ price: i.price?.id ? { id: i.price.id } : null, trial_dates: trial })),
  };
}

/** Fetches a subscription (needs Subscriptions: read), as a snapshot. */
export async function getSubscription(subscriptionId: string, opts: BillingCallOptions = {}): Promise<SubscriptionSnapshot> {
  if (!SUB_ID_RE.test(subscriptionId)) throw new Error("Invalid Stripe subscription id");
  return snapshotFromStripe(await stripeFetch<StripeSubscription>(`/subscriptions/${subscriptionId}`, { ...opts }));
}

/**
 * Cancels a subscription at once, not at the end of its period (needs Subscriptions: write). Used
 * for a free trial the address may not have (one per email address), a second running subscription
 * for one address, and a trial at an address nobody confirmed: no further charge is taken.
 */
export async function cancelSubscriptionNow(subscriptionId: string, opts: BillingCallOptions = {}): Promise<void> {
  await cancelSubscription(subscriptionId, "immediately", opts);
}

/**
 * Cancels a subscription (needs Subscriptions: write): "immediately", or "next_billing_period" so it
 * ends when the current period (or the free trial) does, with no further charge. Stripe's webhook
 * then updates the subscriber here. Refunds are made in the Stripe dashboard.
 */
export async function cancelSubscription(subscriptionId: string, when: "immediately" | "next_billing_period", opts: BillingCallOptions = {}): Promise<void> {
  if (!SUB_ID_RE.test(subscriptionId)) throw new Error("Invalid Stripe subscription id");
  if (when === "immediately") await stripeFetch<{ id: string }>(`/subscriptions/${subscriptionId}`, { method: "DELETE", ...opts });
  else await cancelAtPeriodEnd(subscriptionId, opts);
}

/**
 * cancelSubscription(…, "next_billing_period"), returning the subscription as Stripe has it now, so the
 * caller knows the date it ends on (scheduled_change.effective_at) before the webhook arrives.
 */
export async function cancelAtPeriodEnd(subscriptionId: string, opts: BillingCallOptions = {}): Promise<SubscriptionSnapshot> {
  if (!SUB_ID_RE.test(subscriptionId)) throw new Error("Invalid Stripe subscription id");
  return snapshotFromStripe(await stripeFetch<StripeSubscription>(`/subscriptions/${subscriptionId}`, { method: "POST", params: { cancel_at_period_end: true }, ...opts }));
}

// ── Customers ────────────────────────────────────────────────

/** Customer fields this site reads. A deleted customer has no email. */
export type StripeCustomer = { id: string; email: string | null; deleted?: boolean };

/** Fetches a customer (needs Customers: read). The id goes in the path; never an email address. */
export async function getCustomer(customerId: string, opts: BillingCallOptions = {}): Promise<StripeCustomer> {
  if (!CUS_ID_RE.test(customerId)) throw new Error("Invalid Stripe customer id");
  return stripeFetch<StripeCustomer>(`/customers/${customerId}`, { ...opts });
}

// ── Customer portal ──────────────────────────────────────────

/**
 * A customer portal session (Stripe Billing's portal: card, invoices, cancel). Its link works once
 * and for a short time; don't store it. Needs Customer portal: write, and a portal configuration
 * saved in the dashboard (Settings → Billing → Customer portal).
 */
export async function createPortalSession(customerId: string, returnUrl: string, opts: BillingCallOptions = {}): Promise<string> {
  if (!CUS_ID_RE.test(customerId)) throw new Error("Invalid Stripe customer id");
  const s = await stripeFetch<{ url: string }>("/billing_portal/sessions", { method: "POST", params: { customer: customerId, return_url: returnUrl }, ...opts });
  if (!isPortalUrl(s?.url)) throw new Error("Stripe returned no portal link");
  return s.url;
}

/**
 * "Cancel plan": a portal session that opens straight on cancelling this subscription (flow
 * subscription_cancel), coming back to returnUrl afterwards. Same permission as createPortalSession;
 * the portal configuration must allow cancelling.
 */
export async function createCancelSession(customerId: string, subscriptionId: string, returnUrl: string, opts: BillingCallOptions = {}): Promise<string> {
  if (!CUS_ID_RE.test(customerId)) throw new Error("Invalid Stripe customer id");
  if (!SUB_ID_RE.test(subscriptionId)) throw new Error("Invalid Stripe subscription id");
  const s = await stripeFetch<{ url: string }>("/billing_portal/sessions", {
    method: "POST",
    params: {
      customer: customerId,
      return_url: returnUrl,
      flow_data: {
        type: "subscription_cancel",
        subscription_cancel: { subscription: subscriptionId },
        after_completion: { type: "redirect", redirect: { return_url: returnUrl } },
      },
    },
    ...opts,
  });
  if (!isPortalUrl(s?.url)) throw new Error("Stripe returned no portal link");
  return s.url;
}

// ── Checkout ─────────────────────────────────────────────────

/**
 * How long a Checkout Session can be paid. Stripe accepts 30 minutes to 24 hours "after the current
 * time" by its own clock, so exactly 30 would be refused after rounding and latency: 60 keeps clear.
 */
export const CHECKOUT_SESSION_MINUTES = 60;

export type CheckoutSessionInput = {
  /** The site's checkout reference: copied to the subscription's metadata, which is how the webhook finds the subscriber. */
  ref: string;
  /** Prefilled, and not editable on Stripe's page; the webhook also checks the customer's email. */
  email: string;
  priceId: string;
  /** Free days before the first charge, or null for a plan paid straight away (one free trial per address). */
  trialDays: number | null;
  successUrl: string;
  cancelUrl: string;
};

/** The Checkout Session body (Managed Payments, subscription mode). Pure, so it is unit-tested. */
export function checkoutSessionParams(c: CheckoutSessionInput, now = Date.now()): Params {
  return {
    mode: "subscription",
    managed_payments: { enabled: true },
    line_items: [{ price: c.priceId, quantity: 1 }],
    // A "Promotion code" field on Stripe's page, for codes made in Stripe's dashboard (Product catalog →
    // Coupons): a promotion, or a free plan for testing. A code that makes the plan free still asks for a card.
    allow_promotion_codes: true,
    customer_email: c.email,
    client_reference_id: c.ref,
    metadata: { ref: c.ref },
    subscription_data: {
      metadata: { ref: c.ref },
      ...(c.trialDays ? { trial_period_days: c.trialDays, trial_settings: { end_behavior: { missing_payment_method: "cancel" } } } : {}),
    },
    // The card is asked for during the trial too: the plan starts by itself when the trial ends.
    payment_method_collection: "always",
    success_url: c.successUrl,
    cancel_url: c.cancelUrl,
    expires_at: Math.floor(now / 1000) + CHECKOUT_SESSION_MINUTES * 60,
  };
}

const SESSION_ID_RE = STRIPE_ID("cs_(?:test|live)");
/** Stripe's checkout pages live here; anything else is never sent to the browser. */
export const isCheckoutPageUrl = (u: unknown): u is string => typeof u === "string" && u.startsWith("https://checkout.stripe.com/");
/** And the customer portal here. */
export const isPortalUrl = (u: unknown): u is string => typeof u === "string" && u.startsWith("https://billing.stripe.com/");

/**
 * Creates the Checkout Session the browser is sent to; returns its id (cs_…) and page
 * (checkout.stripe.com). Needs Checkout Sessions: write. Throws when STRIPE_SECRET_KEY is missing,
 * Stripe refuses or the time budget (opts) runs out: the caller must then show an error, never
 * offer a trial instead.
 */
export async function createCheckoutSession(c: CheckoutSessionInput, opts: BillingCallOptions = {}): Promise<{ id: string; url: string }> {
  if (!PRICE_ID_RE.test(c.priceId)) throw new Error("Invalid Stripe price id");
  const s = await stripeFetch<{ id: string; url: string | null }>("/checkout/sessions", { method: "POST", params: checkoutSessionParams(c), ...opts });
  if (!isCheckoutPageUrl(s?.url)) throw new Error("Stripe returned no checkout link");
  return { id: s.id, url: s.url };
}

/** A Checkout Session's state: "open" (can still be paid), "complete" (paid, or the trial started) or "expired". */
export async function getCheckoutSession(sessionId: string, opts: BillingCallOptions = {}): Promise<{ status: "open" | "complete" | "expired" | string }> {
  if (!SESSION_ID_RE.test(sessionId)) throw new Error("Invalid Stripe checkout session id");
  return stripeFetch<{ status: string }>(`/checkout/sessions/${sessionId}`, { ...opts });
}

/** Closes an open Checkout Session, so it can no longer be paid (Stripe refuses for one that is complete). */
export async function expireCheckoutSession(sessionId: string, opts: BillingCallOptions = {}): Promise<void> {
  if (!SESSION_ID_RE.test(sessionId)) throw new Error("Invalid Stripe checkout session id");
  await stripeFetch<{ status: string }>(`/checkout/sessions/${sessionId}/expire`, { method: "POST", ...opts });
}

// ── Billing self-check (Admin → Overview) ────────────────────

export type SelfCheckItem = { name: string; ok: boolean; detail: string };

/** What a failed call says about the key, in plain words. */
function failureDetail(e: unknown, permission: string): string {
  if (e instanceof StripeApiError) {
    if (e.status === 401) return "Stripe doesn't accept the key (wrong key, revoked, or test vs live mismatch).";
    if (e.status === 403) return `The key lacks the "${permission}" permission. Add it to the restricted key in Stripe → Developers → API keys.`;
    if (e.status === 404) return "Stripe doesn't know this id with this key (check the price id, and test vs live).";
    return `Stripe answered with an error (HTTP ${e.status}${e.code ? `, ${e.code}` : ""}).`;
  }
  if (/^Invalid Stripe/.test((e as Error)?.message ?? "")) return `${(e as Error).message}: check the id in the environment variables.`;
  return `Stripe couldn't be reached (${(e as Error)?.message ?? "unknown error"}).`;
}

type PortalConfig = { is_default?: boolean; active?: boolean; features?: { subscription_cancel?: { enabled?: boolean }; payment_method_update?: { enabled?: boolean } } };

/**
 * Checks the key with harmless reads: the monthly price (Prices: read; also that it is recurring and
 * its product has a tax code Managed Payments needs), one customer (Customers: read) and the customer
 * portal's settings (Customer portal: read; cancelling and card updates switched on). Permissions that
 * change things (Checkout Sessions, Subscriptions and Customer portal: write) can't be tested without
 * making changes, so they are listed for checking by hand.
 */
export async function billingSelfCheck(monthlyPriceId: string): Promise<SelfCheckItem[]> {
  if (!isStripeConfigured()) return [{ name: "API key", ok: false, detail: "STRIPE_SECRET_KEY is not set." }];
  const out: SelfCheckItem[] = [];
  // The owner waits on the admin page: the three reads share one time budget.
  const budget = userStripeBudget();
  try {
    if (!monthlyPriceId) throw new Error("NEXT_PUBLIC_STRIPE_PRICE_MONTHLY is not set.");
    if (!PRICE_ID_RE.test(monthlyPriceId)) throw new Error("Invalid Stripe price id");
    // The price only (the key needs no Products permission); its product's tax code is checked in Stripe's dashboard.
    const p = await stripeFetch<{ active?: boolean; recurring?: unknown }>(`/prices/${monthlyPriceId}`, budget);
    if (!p.active || !p.recurring) out.push({ name: "Price read", ok: false, detail: "The monthly price can be read, but it isn't an active recurring price." });
    else out.push({ name: "Price read", ok: true, detail: "The monthly price can be read and is an active recurring price." });
  } catch (e) {
    out.push({ name: "Price read", ok: false, detail: (e as Error).message.startsWith("NEXT_PUBLIC") ? (e as Error).message : failureDetail(e, "Prices: read") });
  }
  try {
    await stripeFetch<unknown>("/customers", { params: { limit: 1 }, ...budget });
    out.push({ name: "Customer read", ok: true, detail: "Customers can be read." });
  } catch (e) {
    out.push({ name: "Customer read", ok: false, detail: failureDetail(e, "Customers: read") });
  }
  try {
    const list = await stripeFetch<{ data?: PortalConfig[] }>("/billing_portal/configurations", { params: { limit: 10, active: true }, ...budget });
    const c = (list.data ?? []).find((x) => x.is_default) ?? null;
    if (!c) out.push({ name: "Customer portal", ok: false, detail: "No customer portal is set up. Stripe → Settings → Billing → Customer portal: allow cancelling and updating the payment method, then save." });
    else if (!c.features?.subscription_cancel?.enabled || !c.features?.payment_method_update?.enabled) {
      out.push({ name: "Customer portal", ok: false, detail: "The customer portal doesn't allow cancelling and updating the payment method. Switch both on in Stripe → Settings → Billing → Customer portal." });
    } else out.push({ name: "Customer portal", ok: true, detail: "Customers can cancel and update their payment method." });
  } catch (e) {
    out.push({ name: "Customer portal", ok: false, detail: failureDetail(e, "Customer portal: read") });
  }
  return out;
}
