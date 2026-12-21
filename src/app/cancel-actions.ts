"use server";

/**
 * "Cancel plan" on the account page: straight to Stripe's cancel page for the subscription (a fresh
 * customer portal session opened on cancelling it), instead of the portal overview that
 * "Manage billing" opens. The same checks as "Manage billing" (openPortal in ./billing-actions.ts):
 * the private account link, a rate limit per connection, and the Stripe customer verified against
 * this subscriber's address before anything is opened.
 * The optional "Why are you canceling?" choice is kept once Stripe's page is about to open: the
 * reason and whether it was a trial or a paid plan, never the address (Admin → Feedback).
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { findByManageToken } from "@/lib/account";
import { cancelReasonLabel } from "@/lib/cancel-reasons";
import { sql } from "@/lib/db";
import { createCancelSession, isStripeConfigured, userStripeBudget } from "@/lib/billing/stripe";
import { verifiedCustomerFor } from "@/lib/billing/subscriptions";
import { clientIp, safeRateLimit } from "@/lib/rate-limit";
import { absoluteUrl, siteConfig } from "@/lib/site";
import type { FormState } from "@/app/actions";

const TRY_AGAIN: FormState = { status: "error", message: "We couldn't open billing just now. Please try again in a minute." };

export async function cancelPlanAction(_prev: FormState, form: FormData): Promise<FormState> {
  let acct: Awaited<ReturnType<typeof findByManageToken>>;
  try {
    acct = await findByManageToken(String(form.get("t") ?? ""));
  } catch (e) {
    console.error("cancel plan: account lookup failed", (e as Error).message);
    return { status: "error", message: "Something went wrong on our side. Please try again in a minute." };
  }
  if (!acct) return { status: "error", message: "This account link isn't valid any more. Ask for a new one below." };
  const subscriptionId = acct.paddle_subscription_id;
  if (!subscriptionId) return { status: "error", message: "There's no plan to cancel for this address." };
  if (!isStripeConfigured()) return { status: "error", message: "Billing management isn't available right now. Please email us and we'll help." };
  const limit = await safeRateLimit(`portal:${clientIp(await headers())}`, 20, 3600);
  if (limit === "error") return TRY_AGAIN;
  if (limit === "limited") return { status: "error", message: "Too many attempts. Please try again later." };
  let url: string;
  try {
    // One time budget for both Stripe calls: the visitor is waiting.
    const budget = userStripeBudget();
    const customerId = await verifiedCustomerFor(acct, budget);
    if (!customerId) {
      const mail = siteConfig.contactEmail;
      return { status: "error", message: `We couldn't open billing for this address. Please email us${mail ? ` at ${mail}` : ""} and we'll help.` };
    }
    url = await createCancelSession(customerId, subscriptionId, absoluteUrl("/account"), budget);
  } catch (e) {
    console.error("cancel session failed", (e as Error).message);
    return TRY_AGAIN;
  }
  await keepReason(acct, form.get("reason"));
  redirect(url); // outside try: redirect() works by throwing
}

/** Stores the chosen reason, at most once a day per subscriber; never holds the cancellation back. */
async function keepReason(acct: { id?: number | string; billing_status?: string | null }, value: unknown): Promise<void> {
  const reason = cancelReasonLabel(value);
  if (!reason) return;
  try {
    if ((await safeRateLimit(`cancel-reason:${acct.id}`, 1, 86_400)) !== "ok") return;
    // Only the day, not the time: a time next to Stripe's cancellation would point to the person.
    await sql`insert into feedback (kind, message, page, created_at) values ('cancel', ${reason}, ${acct.billing_status === "trialing" ? "Free trial" : "Paid plan"}, date_trunc('day', now()))`;
  } catch (e) {
    console.error("cancel reason not stored", (e as Error).message);
  }
}
