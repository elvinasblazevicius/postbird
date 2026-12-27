"use server";

/**
 * Server actions for paid daily alerts: preparing Stripe's checkout page and the
 * account page. Only used when billing is live (src/lib/billing/live.ts).
 */
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { after } from "next/server";
import { cleanCampaign, visitorFromHeaders } from "@/lib/analytics";
import { parseMetaMatch, sendCapiEvent } from "@/lib/meta-capi";
import { planPriceNumber } from "@/lib/early-access-copy";
import { findByManageToken, sendAccountLink } from "@/lib/account";
import { ACCOUNT_COOKIE, rememberAccount } from "@/lib/account-session";
import { BILLING_LIVE } from "@/lib/billing/live";
import { checkoutPageForRef, checkoutReply, continueCheckout, createCheckoutLink, rememberCheckout, resumeCheckout, sendCheckoutLink, type CheckoutState } from "@/lib/billing/checkout-links";
import { planRenewal } from "@/lib/billing/notices";
import { renewalAcknowledged, RENEWAL_ACK_REQUIRED } from "@/lib/billing/renewal-consent";
import { createPortalSession, isStripeConfigured, userStripeBudget } from "@/lib/billing/stripe";
import { checkoutAccountToken, LIVE_STATUSES, startCheckout, verifiedCustomerFor, type BillingTarget, type CheckoutPlan } from "@/lib/billing/subscriptions";
import { sql } from "@/lib/db";
import { clientIp, rateLimit, safeRateLimit } from "@/lib/rate-limit";
import { RETURN_COOKIE, RETURN_MAX_AGE, safeReturnPath } from "@/lib/return-to";
import { isLiveStatus } from "@/lib/billing/statuses";
import { addSavedSearch, ALERT_NAME_MAX, cleanAlertName, followSearch, listSavedSearches, normalizeSearch, removeSavedSearch, renameSavedSearch, replaceSavedSearch, restoreSavedSearch, searchFromSignupForm } from "@/lib/saved-searches";
import { findByUnsubscribeToken, normalizeEmail } from "@/lib/subscribers";
import { absoluteUrl, parseId, siteConfig } from "@/lib/site";
import type { FormState } from "@/app/actions";

export type { CheckoutState };

const SERVER_ERROR = "Something went wrong on our side. Please try again in a minute.";

const planFrom = (form: FormData): CheckoutPlan | null => {
  const raw = String(form.get("plan") ?? "");
  return raw === "monthly" || raw === "quarterly" ? raw : null;
};

/**
 * Validates the trial form, prepares the subscriber and Stripe's checkout page (with the trial);
 * the browser then goes there. A confirmed address, or one that has or had
 * a plan, gets the same "check your inbox" reply either way, and its next step
 * by email (sent after the response, so the reply takes as long as for anyone else).
 */
export async function startCheckoutAction(_prev: CheckoutState, form: FormData): Promise<CheckoutState> {
  if (!BILLING_LIVE) return { status: "error", message: `${siteConfig.premium.name} isn't open yet.` };
  // Honeypot: real visitors never fill this hidden field. Pretend nothing happened.
  if (String(form.get("website") ?? "")) return { status: "idle", message: "" };
  const h = await headers();
  const limit = await safeRateLimit(`checkout:${clientIp(h)}`, 8, 3600);
  if (limit === "error") return { status: "error", message: SERVER_ERROR };
  if (limit === "limited") {
    return { status: "error", message: "Too many attempts from this connection. Please try again in an hour." };
  }
  const email = normalizeEmail(String(form.get("email") ?? ""));
  if (!email) return { status: "error", message: "Enter a valid email address." };
  const plan = planFrom(form);
  if (!plan) return { status: "error", message: "Choose a plan." };
  if (!renewalAcknowledged(form)) return { status: "error", message: RENEWAL_ACK_REQUIRED };
  // The saved search: a search started on the jobs page, with the form's "What should we watch for?" answers.
  const search = searchFromSignupForm(form);
  let attribution: Record<string, string> | null = null;
  try {
    attribution = cleanCampaign(JSON.parse(String(form.get("attribution") || "null")));
  } catch {
    attribution = null;
  }
  try {
    const visitor = visitorFromHeaders(h);
    const res = await startCheckout({ email, plan, search: search || null, source: String(form.get("source") ?? "").slice(0, 40) || undefined, attribution, visitor, renewalConsent: true });
    if (res.ok && "inbox" in res) {
      // Per address too (like the account link), so nobody can flood someone's inbox from many connections.
      if (await rateLimit(`checkout-link:${res.email}`, 3, 3600)) {
        const target = { subscriberId: res.subscriberId, email: res.email, live: res.live };
        after(async () => {
          await sendCheckoutLink(target, { plan, search: search || null, visitor }).catch((e: Error) => console.error("checkout link failed", e.message));
        });
      }
    }
    // A visitor is waiting: at most ~3 s per Stripe call and 6 s in all.
    const page = res.ok && "ref" in res ? await checkoutPageForRef(res.ref, userStripeBudget()) : null;
    const reply = checkoutReply(res, plan, page?.ok ? page.url : null, page && !page.ok ? page.error : undefined);
    if (reply.status === "ready") rememberCheckout(await cookies(), reply.ref, process.env.NODE_ENV === "production");
    return reply;
  } catch (e) {
    console.error("checkout start failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
}

/**
 * The button on /account/continue (the emailed checkout link): uses the link
 * up and prepares the checkout with the terms shown on that page.
 */
export async function continueCheckoutAction(_prev: CheckoutState, form: FormData): Promise<CheckoutState> {
  if (!BILLING_LIVE) return { status: "error", message: `${siteConfig.premium.name} isn't open yet.` };
  const plan = planFrom(form);
  if (!plan) return { status: "error", message: "Choose a plan." };
  if (!renewalAcknowledged(form)) return { status: "error", message: RENEWAL_ACK_REQUIRED };
  const h = await headers();
  const limit = await safeRateLimit(`checkout:${clientIp(h)}`, 8, 3600);
  if (limit === "error") return { status: "error", message: SERVER_ERROR };
  if (limit === "limited") {
    return { status: "error", message: "Too many attempts from this connection. Please try again in an hour." };
  }
  try {
    const res = await continueCheckout(form.get("token"), plan, { renewalConsent: true });
    if (!res.ok) return { status: "error", message: res.error };
    rememberCheckout(await cookies(), res.ref, process.env.NODE_ENV === "production");
    return { status: "ready", message: "", ref: res.ref, email: res.email, plan, trial: res.trial, url: res.url, confirmFirst: false };
  } catch (e) {
    console.error("checkout continue failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
}

/**
 * "Return to checkout" on the page Stripe sends the browser back to when it leaves the checkout
 * page: a fresh checkout page for the same checkout (src/lib/billing/checkout-links.ts).
 */
export async function resumeCheckoutAction(_prev: CheckoutState, form: FormData): Promise<CheckoutState> {
  if (!BILLING_LIVE) return { status: "error", message: `${siteConfig.premium.name} isn't open yet.` };
  const h = await headers();
  const limit = await safeRateLimit(`checkout:${clientIp(h)}`, 8, 3600);
  if (limit === "error") return { status: "error", message: SERVER_ERROR };
  if (limit === "limited") return { status: "error", message: "Too many attempts from this connection. Please try again in an hour." };
  let url: string;
  try {
    const res = await resumeCheckout(form.get("ref"), userStripeBudget());
    if (!res.ok) return { status: "error", message: res.error };
    url = res.url;
  } catch (e) {
    console.error("checkout resume failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
  redirect(url); // outside try: redirect() works by throwing
}

/**
 * Called by the done page (after Stripe's checkout). Once the
 * webhook has linked the subscription, and only for a checkout that created
 * the account, it signs this browser in (the one that just paid) and returns
 * the account page's address; otherwise null (a sign-in link is emailed).
 */
export async function checkoutDoneAction(ref: string): Promise<{ linked: boolean; accountUrl: string | null }> {
  if (typeof ref !== "string") return { linked: false, accountUrl: null };
  const h = await headers();
  if ((await safeRateLimit(`checkout-done:${clientIp(h)}`, 40, 3600)) !== "ok") return { linked: false, accountUrl: null };
  const res = await checkoutAccountToken(ref).catch(() => ({ linked: false, manageToken: null }));
  if (!res.manageToken) return { linked: res.linked, accountUrl: null };
  rememberAccount(await cookies(), res.manageToken, process.env.NODE_ENV === "production");
  return { linked: res.linked, accountUrl: "/account" };
}

/**
 * On the done page, after Stripe's checkout: the same StartTrial or Purchase the pixel
 * reports, sent from the server (Conversions API), for a checkout started here in the last two
 * hours (`ref`), and only with advertising consent (`meta`, from metaMatchValue in ads.tsx).
 */
export async function metaCheckoutAction(ref: string, trial: boolean, meta: string): Promise<void> {
  if (typeof ref !== "string" || ref.length > 100) return;
  const match = parseMetaMatch(meta);
  if (!match) return;
  const h = await headers();
  if ((await safeRateLimit(`meta-checkout:${clientIp(h)}`, 20, 3600)) !== "ok") return;
  // Only a checkout whose page was completed (trial started or paid), and only once per checkout.
  const [row] = await sql<{ email: string; plan: string }[]>`
    update paddle_checkouts c set conversion_sent_at = now() from subscribers s
     where s.id = c.subscriber_id and c.ref = ${ref} and c.created_at > now() - interval '2 hours'
       and (c.completed_at is not null or c.subscription_id is not null) and c.conversion_sent_at is null
     returning s.email, c.plan`.catch(() => []);
  if (!row) return;
  const ip = clientIp(h);
  const ua = h.get("user-agent");
  await sendCapiEvent(trial
    ? { event: "StartTrial", match, email: row.email, ip, ua }
    : { event: "Purchase", match, email: row.email, ip, ua, value: planPriceNumber(row.plan === "quarterly" ? "quarter" : "month"), currency: "USD" });
}

// ── Account page ─────────────────────────────────────────────

const INVALID_LINK: FormState = { status: "error", message: "This browser is no longer signed in. Sign in again to continue." };

async function accountFrom(form: FormData) {
  return findByManageToken(String(form.get("t") ?? ""));
}

/** A lookup that reads the database: "error" (logged) instead of throwing, so the form can say so. */
function orError<T>(name: string, p: Promise<T>): Promise<T | "error"> {
  return p.catch((e: Error) => {
    console.error(`${name} failed`, e.message);
    return "error" as const;
  });
}

/**
 * "Add this search to my alerts" on the jobs page, in a signed-in browser (the account cookie,
 * src/lib/account-session.ts): the search joins the account's alerts, on any plan. (Searches are
 * added here only, never on the account page.)
 */
export async function saveSearchFromJobsAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("save search from jobs", async () => {
    const token = (await cookies()).get(ACCOUNT_COOKIE)?.value ?? "";
    const acct = token ? await findByManageToken(token) : null;
    if (!acct || acct.status !== "confirmed") return { status: "error", message: "Sign in on this browser first: open the sign-in link we email you." };
    const search = normalizeSearch(String(form.get("search") ?? ""));
    if (search === null) return { status: "error", message: "This search can't be saved. Change a filter and try again." };
    const paying = isLiveStatus(acct.billing_status);
    // The alerts of someone whose Premium ended without the free email ever asked for: asking for this search asks for it.
    const wantWeekly = async () => { if (!paying && siteConfig.freeWeeklyEmail) await sql`update subscribers set weekly_email = true, wants_alerts = true where id = ${acct.id} and not weekly_email`; };
    // "Follow this search instead": on the free plan, it becomes the one search.
    if (form.get("instead") === "1" && !paying) {
      await followSearch(acct.id, search);
      await wantWeekly();
      return { status: "success", message: "Done. Your alerts now follow this search." };
    }
    // From "Edit" on the account page: this search replaces that alert's.
    const replace = parseId(form.get("replace"));
    if (replace !== null) {
      const r = await replaceSavedSearch(acct.id, replace, search);
      if (!r.ok) return { status: "error", message: "gone" };
      const paused = (await listSavedSearches(acct.id)).find((x) => x.search === search)?.paused;
      return { status: "success", message: r.unchanged ? "Your alert already uses this search." : r.merged ? "You already had an alert for this search, so the two are now one." : paused ? "Alert updated. It's paused: the free plan follows one search." : "Alert updated. Its new vacancies come with your next email." };
    }
    const res = await addSavedSearch(acct.id, search);
    if (!res.ok) return { status: "error", message: res.error, follows: res.follows };
    await wantWeekly();
    return { status: "success", message: res.added ? "Added to your alerts. Its new vacancies come with your next email." : "This search is already in your alerts." };
  });
}

/**
 * Runs an account-page action: a database error becomes the usual "something went wrong" reply
 * instead of an error page. (Nothing that redirects runs inside it.)
 */
async function guarded(name: string, fn: () => Promise<FormState>): Promise<FormState> {
  try {
    return await fn();
  } catch (e) {
    console.error(`${name} failed`, (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
}

export async function removeSearchAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("remove search", async () => {
    const acct = await accountFrom(form);
    if (!acct) return INVALID_LINK;
    const id = parseId(form.get("id"));
    if (id === null) return { status: "error", message: "Unknown search." };
    const removed = await removeSavedSearch(acct.id, id);
    refresh();
    return { status: "success", message: removed ? "Alert removed." : "That alert was already removed." };
  });
}

/** "Undo" after "Remove" on the account page: the alert's search and name are added back (restoreSavedSearch). */
export async function restoreSearchAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("restore search", async () => {
    const acct = await accountFrom(form);
    if (!acct) return INVALID_LINK;
    const search = normalizeSearch(String(form.get("search") ?? ""));
    const name = cleanAlertName(form.get("name"));
    if (search === null || name === false) return { status: "error", message: "That alert can't be added back. Add it again from the jobs page." };
    // Its old place in the list: when it was first saved, as the page showed it (restoreSavedSearch checks it).
    const at = new Date(String(form.get("at") ?? ""));
    const res = await restoreSavedSearch(acct.id, search, name, Number.isNaN(at.getTime()) ? null : at);
    if (!res.ok) return { status: "error", message: res.error };
    refresh();
    return { status: "success", message: "Alert added back." };
  });
}

/** "Follow this one" beside a paused alert (after Premium ends): it becomes the one search the free plan follows. */
export async function followSearchAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("follow search", async () => {
    const acct = await accountFrom(form);
    if (!acct) return INVALID_LINK;
    const id = parseId(form.get("id"));
    const one = (await listSavedSearches(acct.id)).find((x) => x.id === id);
    if (one) await followSearch(acct.id, one.search);
    refresh();
    return one ? { status: "success", message: "Your free email now follows this search." } : { status: "error", message: "That alert was removed." };
  });
}

/** "Get the free Monday email", for someone whose Premium ended and who never had it: without it no email is sent and the account goes 30 days later. */
export async function startWeeklyAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("start weekly", async () => {
    const acct = await accountFrom(form);
    if (!acct) return INVALID_LINK;
    if (acct.status !== "confirmed" || isLiveStatus(acct.billing_status)) return { status: "error", message: "Reload the page: your plan has changed." };
    await sql`update subscribers set weekly_email = true, wants_alerts = true where id = ${acct.id}`;
    refresh();
    return { status: "success", message: "Done. Your free email comes on Mondays." };
  });
}

/**
 * After "Save changes to this alert" on the jobs page (Edit from the account page): renames the alert, in a
 * signed-in browser (the account cookie, as saveSearchFromJobsAction). Empty: back to its search in words.
 */
export async function renameFromJobsAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("rename from jobs", async () => {
    const token = (await cookies()).get(ACCOUNT_COOKIE)?.value ?? "";
    const acct = token ? await findByManageToken(token) : null;
    if (!acct) return { status: "error", message: "Sign in on this browser first: open the sign-in link we email you." };
    const id = parseId(form.get("id"));
    if (id === null) return { status: "error", message: "Unknown alert." };
    const name = cleanAlertName(form.get("name"));
    if (name === false) return { status: "error", message: `Use at most ${ALERT_NAME_MAX} characters.` };
    if (!(await renameSavedSearch(acct.id, id, name))) return { status: "error", message: "That alert was already removed." };
    return { status: "success", message: name ? `Renamed to “${name}”.` : "Name removed. The alert shows its search instead." };
  });
}

/** Names an alert on the account page (or, left empty, goes back to its description). Only the signed-in account's own alerts. */
export async function renameSearchAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("rename search", async () => {
    const acct = await accountFrom(form);
    if (!acct) return INVALID_LINK;
    const id = parseId(form.get("id"));
    if (id === null) return { status: "error", message: "Unknown search." };
    const name = cleanAlertName(form.get("name"));
    if (name === false) return { status: "error", message: `Use at most ${ALERT_NAME_MAX} characters.` };
    if (!(await renameSavedSearch(acct.id, id, name))) return { status: "error", message: "That alert was already removed." };
    refresh();
    return { status: "success", message: name ? "Name saved." : "Name removed. The alert shows its search again." };
  });
}

export async function frequencyAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("frequency", async () => {
    // The account page (its link, "t"), or the alerts page from an alert email (the unsubscribe token).
    const acct = (await accountFrom(form)) ?? (await findByUnsubscribeToken(form.get("token")));
    if (!acct) return INVALID_LINK;
    const f = String(form.get("frequency") ?? "");
    if (f !== "daily" && f !== "weekly") return { status: "error", message: "Choose daily or weekly." };
    await sql`update subscribers set frequency = ${f} where id = ${acct.id}`;
    // The alerts page has taken its token out of the address: drawn again, it couldn't find the subscriber (the form shows the choice itself).
    if (!form.get("token")) refresh();
    return { status: "success", message: f === "daily" ? "You'll get at most one email a day." : "You'll get at most one email a week." };
  });
}

/** Stops all emails. A Stripe subscription keeps running until it is canceled in billing. */
export async function accountUnsubscribeAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("account unsubscribe", async () => {
    const acct = await accountFrom(form);
    if (!acct) return INVALID_LINK;
    await sql`
      update subscribers set status = 'unsubscribed', unsubscribed_at = now(), confirm_token = null, pending_changes = null
      where id = ${acct.id} and status <> 'unsubscribed'`;
    refresh();
    // Unsubscribing stops alerts, not payments: say so when the plan still charges.
    const renewal = planRenewal(acct);
    if (renewal?.chargesAhead) {
      return { status: "success", message: `You're unsubscribed from alerts. ${renewal.sentence} To stop payments, use “Cancel plan”.` };
    }
    return { status: "success", message: "You're unsubscribed. We won't email you again." };
  });
}

/** Turns emails back on (the account link proves the address is theirs). */
export async function resubscribeAction(_prev: FormState, form: FormData): Promise<FormState> {
  return guarded("resubscribe", async () => {
    const acct = await accountFrom(form);
    if (!acct) return INVALID_LINK;
    await sql`
      update subscribers set status = 'confirmed', confirmed_at = coalesce(confirmed_at, now()), unsubscribed_at = null, wants_alerts = true
      where id = ${acct.id}`;
    refresh();
    return { status: "success", message: "Emails are back on." };
  });
}

/**
 * Opens a fresh Stripe customer portal session (rate-limited per connection),
 * only for a Stripe customer whose email is this subscriber's address.
 */
async function openPortal(target: BillingTarget): Promise<FormState> {
  if (!target.paddle_customer_id && !target.paddle_subscription_id) return { status: "error", message: "There's no billing account for this address yet." };
  if (!isStripeConfigured()) return { status: "error", message: "Billing management isn't available right now. Please email us and we'll help." };
  const h = await headers();
  const limit = await safeRateLimit(`portal:${clientIp(h)}`, 20, 3600);
  if (limit === "error") return { status: "error", message: "We couldn't open billing just now. Please try again in a minute." };
  if (limit === "limited") return { status: "error", message: "Too many attempts. Please try again later." };
  let url: string;
  try {
    // One time budget for every Stripe call below (at most ~3 s each, 6 s in all): the visitor is waiting.
    const budget = userStripeBudget();
    const customerId = await verifiedCustomerFor(target, budget);
    if (!customerId) {
      const mail = siteConfig.contactEmail;
      return { status: "error", message: `We couldn't open billing for this address. Please email us${mail ? ` at ${mail}` : ""} and we'll help.` };
    }
    url = await createPortalSession(customerId, absoluteUrl("/account"), budget);
  } catch (e) {
    console.error("portal session failed", (e as Error).message);
    return { status: "error", message: "We couldn't open billing just now. Please try again in a minute." };
  }
  redirect(url); // outside try: redirect() works by throwing
}

/** "Manage billing": sends the customer to a fresh Stripe customer portal session. "Cancel plan" is ./cancel-actions.ts. */
export async function portalAction(_prev: FormState, form: FormData): Promise<FormState> {
  const acct = await orError("portal", accountFrom(form));
  if (acct === "error") return { status: "error", message: SERVER_ERROR };
  if (!acct) return INVALID_LINK;
  return openPortal(acct);
}

/**
 * "Start your free trial" / "Restart daily alerts" on the account page. The account link only
 * ever reaches the address, so it proves it: straight to the continue page, which offers the
 * trial or not (one per person), instead of the public form and an extra email round trip.
 */
export async function restartPlanAction(_prev: FormState, form: FormData): Promise<FormState> {
  if (!BILLING_LIVE) return { status: "error", message: `${siteConfig.premium.name} isn't open yet.` };
  let target: string;
  try {
    const acct = await accountFrom(form);
    if (!acct) return INVALID_LINK;
    if (LIVE_STATUSES.includes(acct.billing_status)) return { status: "error", message: "You already have daily alerts." };
    target = `/account/continue?token=${await createCheckoutLink(acct.id, { plan: "quarterly", search: null })}`;
  } catch (e) {
    console.error("restart plan failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
  redirect(target); // outside try: redirect() works by throwing
}

/** "Email me a sign-in link" on the alerts page (an alert email's link): the full account, by email. */
export async function unsubscribeSignInLinkAction(_prev: FormState, form: FormData): Promise<FormState> {
  return emailLinkFromAlerts(form, "manage");
}

/**
 * "Email me a link to cancel" on the unsubscribe and alerts pages. Its token is the unsubscribe
 * link's, which is in every email and never changes, so it doesn't open billing itself: it emails a
 * sign-in link, worded for cancelling.
 */
export async function unsubscribeCancelLinkAction(_prev: FormState, form: FormData): Promise<FormState> {
  return emailLinkFromAlerts(form, "cancel");
}

async function emailLinkFromAlerts(form: FormData, purpose: "manage" | "cancel"): Promise<FormState> {
  const sub = await orError("cancel link", findByUnsubscribeToken(form.get("token")));
  if (sub === "error") return { status: "error", message: SERVER_ERROR };
  if (!sub) return { status: "error", message: "This link isn't valid any more. Use the link in your latest email from us." };
  // Signing in from here goes to the account page: a "back to" page saved by an earlier sign-in form is dropped.
  (await cookies()).delete(RETURN_COOKIE);
  const h = await headers();
  const limit = await safeRateLimit(`account-login:${clientIp(h)}`, 5, 3600);
  if (limit === "error") return { status: "error", message: SERVER_ERROR };
  if (limit === "limited") {
    return { status: "error", message: "Too many requests from this connection. Please try again in an hour." };
  }
  try {
    // Sent after the response, like the account link below, so the reply always takes as long.
    if (await rateLimit(`account-link:${sub.email}`, 3, 3600)) {
      const email = sub.email;
      after(async () => {
        await sendAccountLink(email, purpose).catch((e: Error) => console.error("account link failed", e.message));
      });
    }
  } catch (e) {
    console.error("cancel link failed", (e as Error).message);
  }
  return { status: "success", message: purpose === "cancel" ? "We've emailed you a link to cancel your plan." : "We've emailed you a sign-in link. It works for 24 hours." };
}

const LOGIN_MESSAGE = "If this address has an account with us, we've emailed it the link. It can take a minute or two to arrive; check your spam folder too.";

/**
 * "Email me my account link" (also "Email me a link to cancel"). Always the same answer, so it
 * can't tell anyone who is subscribed. Only the rate limits are awaited: the lookup and the send
 * run after the response (after()), so the reply takes as long whether or not the address has an
 * account (as in startCheckoutAction).
 */
export async function accountLinkAction(_prev: FormState, form: FormData): Promise<FormState> {
  if (String(form.get("website") ?? "")) return { status: "success", message: LOGIN_MESSAGE };
  const h = await headers();
  const limit = await safeRateLimit(`account-login:${clientIp(h)}`, 5, 3600);
  if (limit === "error") return { status: "error", message: SERVER_ERROR };
  if (limit === "limited") {
    return { status: "error", message: "Too many requests from this connection. Please try again in an hour." };
  }
  const email = normalizeEmail(String(form.get("email") ?? ""));
  if (!email) return { status: "error", message: "Enter a valid email address." };
  const purpose = form.get("intent") === "cancel" ? "cancel" : "manage";
  // Back to the page they signed in from, when they open the emailed link in this browser.
  const back = purpose === "manage" ? safeReturnPath(form.get("next")) : null;
  // A newer request replaces an older one; a cancel link or the plain sign-in page goes to the account page.
  if (back) {
    (await cookies()).set(RETURN_COOKIE, back, { maxAge: RETURN_MAX_AGE, path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
  } else {
    (await cookies()).delete(RETURN_COOKIE);
  }
  try {
    // Per address too, so nobody can flood someone's inbox from many connections.
    if (await rateLimit(`account-link:${email}`, 3, 3600)) {
      after(async () => {
        await sendAccountLink(email, purpose).catch((e: Error) => console.error("account link failed", e.message));
      });
    }
  } catch (e) {
    console.error("account link failed", (e as Error).message);
  }
  return { status: "success", message: LOGIN_MESSAGE };
}
