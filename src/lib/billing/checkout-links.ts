/**
 * Checkout through a link that reached the address's mailbox (server only):
 * for addresses the public form must not start a plan for (a confirmed owner,
 * or one that has or had a plan), and from places where the address is already
 * proven (the account page, the free weekly email).
 *
 * Trade-off: the public form answers new or unconfirmed addresses with Stripe
 * and everyone else with "check your inbox", so it does reveal that one bit
 * about an address. Hiding it would mean emailing every genuine new customer a
 * link before checkout; that was judged not worth it. The account link and the
 * checkout terms only ever go to the address itself.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { sendAccountLink } from "@/lib/account";
import {
  CHECKOUT_SESSION_MINUTES, createCheckoutSession, expireCheckoutSession, getCheckoutSession, isStripeConfigured, userStripeBudget, type BillingCallOptions,
} from "@/lib/billing/stripe";
import {
  CHECKOUT_ALREADY_OPEN, CHECKOUT_UNAVAILABLE, hadTrialBefore, LIVE_STATUSES, OPEN_CHECKOUT_MINUTES, priceIdFor, TOKEN_RE,
  type CheckoutPlan, type PlanHistory, type StartCheckoutResult,
} from "@/lib/billing/subscriptions";
import { trialUsedElsewhere } from "@/lib/billing/trial-markers";
import { sql, transaction } from "@/lib/db";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { checkoutLinkEmail } from "@/lib/email-templates";
import { takeDailyQuota } from "@/lib/rate-limit";
import { renewalTermsVersion } from "@/lib/billing/renewal-consent";
import { sharedSecret } from "@/lib/server-secret";
import { recordOpsEvent } from "@/lib/ops-events";
import { absoluteUrl, siteConfig } from "@/lib/site";

/** How long an emailed checkout link works. */
export const CHECKOUT_LINK_HOURS = 24;
/** At most this many checkout emails per address in any 24 hours (like the account link). */
export const CHECKOUT_LINKS_PER_DAY = 5;

/** The one reply the trial form gives for an address that has or had a plan. */
export const CHECK_INBOX = "Check your inbox: we've emailed this address a link to continue.";

export type CheckoutState =
  | { status: "idle" | "error"; message: string }
  /**
   * The checkout is prepared: the browser goes to url (Stripe's checkout page). trial: false only on
   * the continue page (an address that has had its free trial). confirmFirst: the address isn't
   * proven (the public form), so after checkout the page asks to confirm it from the inbox.
   */
  | { status: "ready"; message: string; ref: string; email: string; plan: CheckoutPlan; trial: boolean; url: string; confirmFirst: boolean }
  /** The address has or had a plan: the same reply either way; the next step was emailed. */
  | { status: "inbox"; message: string };

/**
 * What the trial form shows for startCheckout's result and the checkout page's address (url, or the
 * message to show instead: pageError). Pure, so it is unit-tested.
 */
export function checkoutReply(res: StartCheckoutResult, plan: CheckoutPlan, url: string | null, pageError?: string): CheckoutState {
  if (!res.ok) return { status: "error", message: res.error };
  if ("inbox" in res) return { status: "inbox", message: CHECK_INBOX };
  if (!url) return { status: "error", message: pageError ?? CHECKOUT_UNAVAILABLE };
  return { status: "ready", message: "", ref: res.ref, email: res.email, plan, trial: true, url, confirmFirst: true };
}

/**
 * Where Stripe sends the browser back: the done page after paying, the closed page (with "Return to
 * checkout") otherwise. Neither address carries the checkout reference: it waits in this browser's
 * CHECKOUT_COOKIE, so it never reaches an address bar, a history or an analytics page view.
 */
export function checkoutReturnUrls(): { successUrl: string; cancelUrl: string } {
  return { successUrl: absoluteUrl("/checkout/done"), cancelUrl: absoluteUrl("/checkout/closed") };
}

/** This browser's last prepared checkout (its reference), for the pages Stripe sends it back to. */
export const CHECKOUT_COOKIE = "pb_checkout";
/** As long as the done and closed pages can use it (CHECKOUT_RETURN_HOURS). */
export const CHECKOUT_COOKIE_MAX_AGE = 2 * 3600;

type CookieJar = { set: (name: string, value: string, opts: Record<string, unknown>) => unknown };
/** Remembers the checkout this browser is sent to (http-only, only sent to /checkout pages). */
export function rememberCheckout(jar: CookieJar, ref: string, secure: boolean): void {
  jar.set(CHECKOUT_COOKIE, ref, { maxAge: CHECKOUT_COOKIE_MAX_AGE, path: "/checkout", sameSite: "lax", httpOnly: true, secure });
}

/** Thrown when an earlier checkout page of the address was already completed: its plan is on the way. */
export class CheckoutStarted extends Error {
  constructor() {
    super("checkout already completed");
  }
}
export const PLAN_STARTED = "Your plan has already started: check your inbox for the next step.";

/**
 * Closes the address's checkout pages still open from earlier checkouts (each could still be paid,
 * so two would be two charges). Throws CheckoutStarted if one of them was completed meanwhile, and
 * any Stripe error as it is (the caller then prepares nothing: better no page than a second payable one).
 */
export async function closeOpenPages(subscriberId: number, opts: BillingCallOptions): Promise<void> {
  // A page completed in the last few minutes whose subscription Stripe hasn't reported yet: that plan
  // is on its way. (Longer ago, it was held back, e.g. a second free trial: then a new page is fine.)
  const [done] = await sql`
    select 1 from paddle_checkouts
    where subscriber_id = ${subscriberId} and subscription_id is null and completed_at > now() - interval '15 minutes'`;
  if (done) throw new CheckoutStarted();
  const open = await sql<{ ref: string; stripe_session_id: string }[]>`
    select ref, stripe_session_id from paddle_checkouts
    where subscriber_id = ${subscriberId} and subscription_id is null and completed_at is null and stripe_session_id is not null
      and created_at > now() - make_interval(hours => ${CHECKOUT_RETURN_HOURS}) - make_interval(mins => ${CHECKOUT_SESSION_MINUTES})`;
  for (const o of open) {
    const st = (await getCheckoutSession(o.stripe_session_id, opts)).status;
    if (st === "complete") {
      await sql`update paddle_checkouts set completed_at = coalesce(completed_at, now()) where ref = ${o.ref}`;
      throw new CheckoutStarted();
    }
    if (st === "open") await expireCheckoutSession(o.stripe_session_id, opts);
    await sql`update paddle_checkouts set stripe_session_id = null where ref = ${o.ref} and stripe_session_id = ${o.stripe_session_id}`;
  }
}

/**
 * Stripe's checkout page for this checkout: the chosen plan, with the free trial (trial) or paid
 * straight away, the email prefilled and locked, the checkout reference on the subscription. Any
 * page of the address's earlier checkouts that is still open is closed first. Returns the session
 * (its id is stored with the checkout once the checkout row exists). Throws when Stripe isn't set up
 * or doesn't answer in time (opts), or CheckoutStarted: the caller shows CHECKOUT_UNAVAILABLE or
 * PLAN_STARTED, and never offers the trial instead.
 */
export async function stripeCheckoutPage(
  c: { ref: string; subscriberId: number; email: string; plan: CheckoutPlan; trial: boolean },
  opts: BillingCallOptions = {},
): Promise<{ id: string; url: string }> {
  if (!isStripeConfigured()) throw new Error("STRIPE_SECRET_KEY is not set");
  await closeOpenPages(c.subscriberId, opts);
  const session = await createCheckoutSession({
    ref: c.ref, email: c.email, priceId: priceIdFor(c.plan),
    trialDays: c.trial ? siteConfig.premium.trialDays : null,
    ...checkoutReturnUrls(),
  }, opts);
  // Stored in one step that also returns the page it replaces: two presses at once (two tabs) each make
  // a page, and the one replaced is closed, so only one can be paid.
  const [prev] = await sql<{ old: string | null }[]>`
    update paddle_checkouts c set stripe_session_id = ${session.id}
    from (select ref, stripe_session_id as old from paddle_checkouts where ref = ${c.ref} for update) o
    where c.ref = o.ref returning o.old`;
  // The account was deleted while this page was being made (its checkout row went with it; a row that isn't
  // made yet is normal for a link's first press). The page is closed so it can't start a plan with no account
  // behind it; the caller shows CHECKOUT_UNAVAILABLE.
  if (!prev && !(await sql`select 1 from subscribers where id = ${c.subscriberId}`).length) {
    await expireCheckoutSession(session.id, opts).catch((e) => recordOpsEvent("webhook", `Billing: couldn't close a Stripe checkout page of a deleted account (${session.id.slice(0, 14)}…): ${(e as Error).message}`));
    throw new Error("The checkout is gone (account deleted)");
  }
  if (prev?.old && prev.old !== session.id) {
    // Shown in Admin → Overview if Stripe couldn't close it: the replaced page could still be paid.
    await expireCheckoutSession(prev.old, opts).catch((e) => recordOpsEvent("webhook", `Billing: couldn't close a replaced Stripe checkout page (${prev.old!.slice(0, 14)}…): ${(e as Error).message}`));
  }
  return session;
}

/**
 * The page for a checkout the public form just prepared (startCheckout): Stripe's page with the
 * trial, or the reply to show instead.
 */
export async function checkoutPageForRef(ref: string, opts: BillingCallOptions = {}): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const [c] = await sql<{ subscriber_id: number; plan: CheckoutPlan; trial_allowed: boolean | null; email: string }[]>`
    select c.subscriber_id::int as subscriber_id, c.plan, c.trial_allowed, s.email
    from paddle_checkouts c join subscribers s on s.id = c.subscriber_id where c.ref = ${ref}`;
  if (!c) return { ok: false, error: CHECKOUT_UNAVAILABLE };
  try {
    const page = await stripeCheckoutPage({ ref, subscriberId: c.subscriber_id, email: c.email, plan: c.plan, trial: c.trial_allowed !== false }, opts);
    return { ok: true, url: page.url };
  } catch (e) {
    if (e instanceof CheckoutStarted) return { ok: false, error: PLAN_STARTED };
    console.error("checkout session failed", (e as Error).message);
    return { ok: false, error: CHECKOUT_UNAVAILABLE };
  }
}

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const newToken = () => randomBytes(24).toString("base64url");

export const continueUrl = (token: string) => absoluteUrl(`/account/continue?token=${token}`);

/** A new single-use checkout link for this subscriber; returns its token (only the hash is stored). */
export async function createCheckoutLink(subscriberId: number, opts: { plan: CheckoutPlan; search: string | null; visitor?: string | null }): Promise<string> {
  const token = newToken();
  await sql`
    insert into checkout_links (token_hash, subscriber_id, plan, search, visitor, expires_at)
    values (${hashToken(token)}, ${subscriberId}, ${opts.plan}, ${opts.search}, ${opts.visitor ?? null}, now() + make_interval(hours => ${CHECKOUT_LINK_HOURS}))`;
  return token;
}

/** How long the checkout link in a free weekly email works (until about the next one). */
export const WEEKLY_LINK_DAYS = 7;

/**
 * Single-use checkout links for one week's free weekly emails, by subscriber id.
 * The token is derived from the server secret, the week and the subscriber, not
 * random: a retried send must carry exactly the same message, or Resend refuses
 * its idempotency key (a used link stays used; on conflict nothing changes).
 * Empty without a server secret: the email then links to the public trial page.
 */
export async function weeklyCheckoutLinks(periodKey: string, rows: { subscriberId: number; search: string | null }[]): Promise<Map<number, string>> {
  const secret = sharedSecret();
  const out = new Map<number, string>();
  if (!secret || rows.length === 0) return out;
  for (const r of rows) out.set(r.subscriberId, createHmac("sha256", secret).update(`weekly-checkout:${periodKey}:${r.subscriberId}`).digest("base64url"));
  await sql`
    insert into checkout_links (token_hash, subscriber_id, plan, search, expires_at, no_sign_in)
    select t.h, t.id, 'quarterly', t.search, now() + make_interval(days => ${WEEKLY_LINK_DAYS}), true
    from unnest(${rows.map((r) => hashToken(out.get(r.subscriberId)!))}::text[], ${rows.map((r) => r.subscriberId)}::bigint[], ${rows.map((r) => r.search)}::text[]) as t(h, id, search)
    on conflict (token_hash) do nothing`;
  return out;
}

/**
 * Emails the next step to an address startCheckout answered with `inbox`. Never
 * throws for a send that failed (the caller's reply doesn't change). Returns
 * whether an email went out.
 */
export async function sendCheckoutLink(
  target: { subscriberId: number; email: string; live: boolean },
  opts: { plan: CheckoutPlan; search: string | null; visitor?: string | null },
): Promise<boolean> {
  if (isEmailConfigured() && !(await takeDailyQuota(`checkout-link-day|${target.email}`, CHECKOUT_LINKS_PER_DAY))) {
    console.info("checkout link: daily limit reached for this address"); // the address itself is never logged
    return false;
  }
  // A plan is running: nothing to buy; the account link, worded for it.
  if (target.live) return sendAccountLink(target.email, "already");
  const token = await createCheckoutLink(target.subscriberId, opts);
  const res = await sendEmail({
    to: target.email,
    ...checkoutLinkEmail({ continueUrl: continueUrl(token), hours: CHECKOUT_LINK_HOURS }),
    idempotencyKey: `checkout-link:${target.subscriberId}:${hashToken(token).slice(0, 16)}`,
  });
  if (!res.ok) {
    // Not sent: the link would never be used.
    await sql`delete from checkout_links where token_hash = ${hashToken(token)}`.catch(() => {});
    if (!res.skipped) console.warn("checkout link not sent", res.error);
  }
  return res.ok;
}

/**
 * What the continue page offers for this address now: "live" (a plan is
 * running), "returning" (had a plan: no trial) or "new" (never had one: the
 * trial, e.g. after its trial marker expired).
 */
export type LinkState = "live" | "returning" | "new";

async function stateOf(subscriberId: number): Promise<{ email: string; state: LinkState } | null> {
  const [s] = await sql<(PlanHistory & { email: string })[]>`
    select email, confirmed_at, paddle_subscription_id, billing_status, trial_ends_at, canceled_at, unconfirmed_trial_sub from subscribers where id = ${subscriberId}`;
  if (!s) return null;
  const state: LinkState = LIVE_STATUSES.includes(s.billing_status) ? "live"
    : hadTrialBefore(s, await trialUsedElsewhere(s.email, subscriberId)) ? "returning" : "new";
  return { email: s.email, state };
}

export type CheckoutLink = { email: string; plan: CheckoutPlan; state: LinkState };

/** The link behind a token, if it is unused and unexpired (looking doesn't use it up). */
export async function findCheckoutLink(token: unknown): Promise<CheckoutLink | null> {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return null;
  const [link] = await sql<{ subscriber_id: number; plan: CheckoutPlan }[]>`
    select subscriber_id::int as subscriber_id, plan from checkout_links
    where token_hash = ${hashToken(token)} and used_at is null and expires_at > now()`;
  if (!link) return null;
  const st = await stateOf(link.subscriber_id);
  return st ? { email: st.email, plan: link.plan, state: st.state } : null;
}

export type ContinueResult =
  | { ok: true; ref: string; email: string; trial: boolean; url: string }
  | { ok: false; error: string; used?: boolean };

export const LINK_USED = "This link has already been used or has expired. Start again from the free trial page and we'll email you a new one.";
/** Shown to a second press of the button while the first is still preparing the checkout. */
export const LINK_BUSY = "Your checkout is being prepared. If it doesn't open, try again in a minute.";

/**
 * How long one press of the continue button holds its link while preparing the checkout: a second
 * press meanwhile (a double click) prepares nothing, and a press whose request died gives the link
 * back after this. Far longer than the Stripe calls may take (USER_STRIPE_TOTAL_MS).
 */
export const LINK_CLAIM_SECONDS = 30;

/**
 * The continue page's button: claims the link (with a lease), prepares the checkout with the
 * address's terms, and only then uses the link up, together with the checkout record, in one
 * transaction and only under its own claim. So a double click can't prepare two checkouts, and a
 * press that fails or dies leaves the link usable. If Stripe's checkout can't be prepared, nothing
 * is offered instead (never the trial to an address that had one). The link
 * reached the mailbox, so paying confirms the address (address_proven).
 */
export async function continueCheckout(token: unknown, plan: CheckoutPlan, opts: { renewalConsent?: boolean } = {}): Promise<ContinueResult> {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return { ok: false, error: LINK_USED, used: true };
  const hash = hashToken(token);
  const claim = newToken();
  const [link] = await sql<{ subscriber_id: number; search: string | null; visitor: string | null; no_sign_in: boolean }[]>`
    update checkout_links set claim = ${claim}, claimed_at = now()
    where token_hash = ${hash} and used_at is null and expires_at > now()
      and (claimed_at is null or claimed_at < now() - make_interval(secs => ${LINK_CLAIM_SECONDS}))
    returning subscriber_id::int as subscriber_id, search, visitor, no_sign_in`;
  if (!link) {
    // Still unused: another press is preparing its checkout right now.
    const [busy] = await sql`select 1 from checkout_links where token_hash = ${hash} and used_at is null and expires_at > now()`;
    return busy ? { ok: false, error: LINK_BUSY } : { ok: false, error: LINK_USED, used: true };
  }
  const release = () => sql`update checkout_links set claim = null, claimed_at = null where token_hash = ${hash} and claim = ${claim}`.catch(() => {});
  /** Uses the link up under this claim, and records the checkout (if any) in the same transaction. False if the claim was lost. */
  const consumeLink = (checkout?: { ref: string; trialAllowed: boolean; sessionId: string }) => transaction(async (tx) => {
    const [used] = await tx`
      update checkout_links set used_at = now(), claim = null, claimed_at = null
      where token_hash = ${hash} and claim = ${claim} and used_at is null returning 1 as ok`;
    if (!used) return false;
    if (checkout) {
      // The wording agreed to: the trial's, or (no trial for this address) the plan's.
      const consentVersion = opts.renewalConsent ? renewalTermsVersion(checkout.trialAllowed, plan) : null;
      await tx`
        insert into paddle_checkouts (ref, subscriber_id, plan, search, new_subscriber, visitor, trial_allowed, address_proven, renewal_consent_at, renewal_terms_version, no_sign_in, stripe_session_id)
        values (${checkout.ref}, ${link.subscriber_id}, ${plan}, ${link.search}, true, ${link.visitor}, ${checkout.trialAllowed}, true,
                case when ${consentVersion}::text is not null then now() end, ${consentVersion}, ${link.no_sign_in}, ${checkout.sessionId})`;
    }
    return true;
  });

  try {
    const st = await stateOf(link.subscriber_id);
    if (!st) return { ok: false, error: LINK_USED, used: true };
    if (st.state === "live") {
      await consumeLink();
      return { ok: false, error: "This address already has daily alerts. Sign in to your account to see them." };
    }

    // A recent checkout may still be open or being paid (two would be two charges): the link stays usable.
    const [open] = await sql`
      select 1 from paddle_checkouts
      where subscriber_id = ${link.subscriber_id} and subscription_id is null
        and created_at > now() - make_interval(mins => ${OPEN_CHECKOUT_MINUTES}) limit 1`;
    if (open) {
      await release();
      return { ok: false, error: CHECKOUT_ALREADY_OPEN };
    }

    const ref = newToken();
    // One free trial per address: a returning customer's plan is paid straight away.
    const trial = st.state !== "returning";
    let session: { id: string; url: string };
    const budget = userStripeBudget();
    try {
      // A visitor is waiting: at most ~3 s per Stripe call and 6 s in all. (The checkout row doesn't
      // exist yet: the session id is stored with it below.)
      session = await stripeCheckoutPage({ ref, subscriberId: link.subscriber_id, email: st.email, plan, trial }, budget);
    } catch (e) {
      await release();
      if (e instanceof CheckoutStarted) return { ok: false, error: PLAN_STARTED };
      console.error("checkout session failed", (e as Error).message);
      return { ok: false, error: CHECKOUT_UNAVAILABLE };
    }
    // Lost the claim (this press took longer than its lease and another one took over): that one
    // opens the checkout, and the page made here is closed so it can't be paid as well.
    if (!(await consumeLink({ ref, trialAllowed: trial, sessionId: session.id }))) {
      await expireCheckoutSession(session.id, budget).catch(() => {});
      return { ok: false, error: LINK_BUSY };
    }
    return { ok: true, ref, email: st.email, trial, url: session.url };
  } catch (e) {
    await release();
    throw e;
  }
}

// ── Back from Stripe's checkout page ─────────────────────────

/** How long after it was prepared a checkout can be reopened, or its done page read. */
export const CHECKOUT_RETURN_HOURS = 2;

/** completed: null when Stripe couldn't be asked just now (the done page then says it is still confirming). */
export type CheckoutInfo = { plan: CheckoutPlan; trial: boolean; confirmFirst: boolean; started: boolean; completed: boolean | null };

/**
 * The checkout behind a reference this browser was given (the done and closed pages), if it was
 * prepared in the last CHECKOUT_RETURN_HOURS. started: Stripe has reported its subscription.
 * completed: its checkout page was completed (paid, or the trial started), as Stripe's webhook
 * reported or Stripe says now; only then does the done page say so and report the conversion.
 */
export async function findCheckout(ref: unknown, opts: BillingCallOptions = {}): Promise<CheckoutInfo | null> {
  if (typeof ref !== "string" || !TOKEN_RE.test(ref)) return null;
  const [c] = await sql<{ plan: CheckoutPlan; trial_allowed: boolean | null; address_proven: boolean; started: boolean; completed: boolean; stripe_session_id: string | null }[]>`
    select plan, trial_allowed, address_proven, subscription_id is not null as started, completed_at is not null as completed, stripe_session_id from paddle_checkouts
    where ref = ${ref} and created_at > now() - make_interval(hours => ${CHECKOUT_RETURN_HOURS})`;
  if (!c) return null;
  let completed: boolean | null = c.completed || c.started;
  if (!completed && c.stripe_session_id && isStripeConfigured()) {
    completed = await getCheckoutSession(c.stripe_session_id, opts).then((x) => x.status === "complete", () => null);
    if (completed) await sql`update paddle_checkouts set completed_at = coalesce(completed_at, now()) where ref = ${ref}`;
  }
  return { plan: c.plan, trial: c.trial_allowed !== false, confirmFirst: !c.address_proven, started: c.started, completed };
}

export const CHECKOUT_GONE = "This checkout has expired. Start again from the free trial page.";

/**
 * "Return to checkout" after leaving Stripe's page: a new checkout page for the same checkout (same
 * address, plan and terms; the old page is closed first), while nothing has started from it and the
 * address has no running plan.
 */
export async function resumeCheckout(ref: unknown, opts: BillingCallOptions = {}): Promise<{ ok: true; url: string } | { ok: false; error: string; started?: boolean }> {
  if (typeof ref !== "string" || !TOKEN_RE.test(ref)) return { ok: false, error: CHECKOUT_GONE };
  const [c] = await sql<{ started: boolean; billing_status: string }[]>`
    select c.subscription_id is not null or c.completed_at is not null as started, s.billing_status
    from paddle_checkouts c join subscribers s on s.id = c.subscriber_id
    where c.ref = ${ref} and c.created_at > now() - make_interval(hours => ${CHECKOUT_RETURN_HOURS})`;
  if (!c) return { ok: false, error: CHECKOUT_GONE };
  if (c.started || (LIVE_STATUSES as string[]).includes(c.billing_status)) return { ok: false, started: true, error: PLAN_STARTED };
  const page = await checkoutPageForRef(ref, opts);
  return page.ok ? page : { ok: false, error: page.error, ...(page.error === PLAN_STARTED ? { started: true } : {}) };
}
