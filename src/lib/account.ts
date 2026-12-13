/** The subscriber's account page (/account?t=<manage_token>): lookups and the "email me my link" message. */
import { createHash, randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { accountLinkEmail } from "@/lib/email-templates";
import { takeDailyQuota } from "@/lib/rate-limit";
import { absoluteUrl } from "@/lib/site";
import type { BillingStatus, PlanInterval } from "@/lib/billing/subscriptions";

export type Account = {
  id: number;
  email: string;
  status: "pending" | "confirmed" | "unsubscribed";
  /** Signed up (and confirmed) for the free weekly email; only sent while there is no plan. */
  weekly_email: boolean;
  frequency: "daily" | "weekly";
  billing_status: BillingStatus;
  plan_interval: PlanInterval | null;
  trial_ends_at: Date | null;
  current_period_end: Date | null;
  cancel_at: Date | null;
  canceled_at: Date | null;
  confirmed_at: Date | null;
  paddle_customer_id: string | null;
  /** Set once the Paddle customer was checked against this address (see verifiedCustomerFor). */
  paddle_customer_verified_at: Date | null;
  paddle_subscription_id: string | null;
  /** A trial canceled because the address wasn't confirmed in time (see PlanHistory). */
  unconfirmed_trial_sub: string | null;
  unsubscribe_token: string;
  manage_token: string;
  /** A plan given for free by the site owner (migration 037). */
  plan_gift: boolean;
};

/** Tokens are 64 hex characters (see db/migrations/004_billing.sql). */
export function isManageToken(t: unknown): t is string {
  return typeof t === "string" && /^[0-9a-f]{64}$/.test(t);
}

export async function findByManageToken(t: unknown): Promise<Account | null> {
  if (!isManageToken(t)) return null;
  const [row] = await sql<Account[]>`
    select id::int as id, email, status, weekly_email, frequency, billing_status, plan_interval, trial_ends_at, current_period_end, cancel_at, canceled_at, confirmed_at, plan_gift,
           paddle_customer_id, paddle_customer_verified_at, paddle_subscription_id, unconfirmed_trial_sub, unsubscribe_token, manage_token
    from subscribers where manage_token = ${t}`;
  return row ?? null;
}

export const accountUrl = (manageToken: string) => absoluteUrl(`/account?t=${manageToken}`);

/** A new account token: 64 hex characters, like the database default (see isManageToken). */
const newManageToken = () => randomBytes(32).toString("hex");

/**
 * At most this many account-link emails per address in any 24 hours, on top
 * of the callers' hourly limits (3 per hour per address), so nobody can flood
 * someone's inbox all day.
 */
export const ACCOUNT_LINKS_PER_DAY = 5;

/**
 * What the email is for, which only changes its wording: "manage" (the
 * account link), "cancel" (the same link, worded for cancelling a plan) or
 * "already" (someone started a checkout with an address that already has
 * daily alerts).
 */
export type AccountLinkPurpose = "manage" | "cancel" | "already" | "gift";

/**
 * Emails a sign-in link to the address (only ever to the address itself): /account/signin, working for
 * 24 hours on any number of devices; each browser that opens it stays signed in (it remembers the
 * account link, which never changes when emailed, so no other device is signed out). Alert emails don't
 * carry it: theirs only manage searches and emails. "Sign out on all devices" (replaceAccountLink
 * below) signs every browser out. Returns false if sending failed. Over the daily cap nothing is sent,
 * and it returns true like a send, so callers reply the same either way (nothing about the address is
 * revealed). Callers on public forms run it after the response (after() in src/app/billing-actions.ts),
 * so the time the reply takes reveals nothing either. The purpose only changes the email's wording.
 */
export async function sendAccountLink(email: string, purpose: AccountLinkPurpose = "manage"): Promise<boolean> {
  // Counted before the lookup, so addresses with and without an account are treated alike.
  if (isEmailConfigured() && !(await takeDailyQuota(`account-link-day|${email}`, ACCOUNT_LINKS_PER_DAY))) {
    console.info("account link: daily limit reached for this address"); // the address itself is never logged
    return true;
  }
  const [row] = await sql<{ id: number; manage_token: string; unsubscribe_token: string }[]>`
    select id::int as id, manage_token, unsubscribe_token from subscribers where email = ${email}`;
  if (!row) {
    console.info("account link: no subscriber with that address"); // the address itself is never logged
    return true; // nothing to send; callers reply the same either way
  }
  // A gift is a billing email (the plan is theirs to keep, nothing asked for): the lasting account link.
  const url = purpose === "gift" ? accountUrl(row.manage_token) : absoluteUrl(`/account/signin?k=${await createSignInLink(row.id)}`);
  const oneClick = absoluteUrl(`/api/unsubscribe?token=${row.unsubscribe_token}`);
  const res = await sendEmail({
    to: email,
    ...accountLinkEmail({ accountUrl: url, unsubscribeUrl: absoluteUrl(`/alerts/unsubscribe?token=${row.unsubscribe_token}`), purpose }),
    headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    // Its own key per send, so Resend doesn't take a second request for a repeat.
    idempotencyKey: `account-link:${row.id}:${randomBytes(8).toString("hex")}`,
  });
  return res.ok || Boolean(res.skipped);
}

/** How long an emailed sign-in link works. */
export const SIGN_IN_LINK_HOURS = 24;
const SIGN_IN_LINK = /^[0-9a-f]{64}$/;
const linkHash = (raw: string) => createHash("sha256").update(raw).digest("hex");

/** Peeks at a sign-in link without using it: the address it signs in, or null (old, unknown, malformed). */
export async function signInLinkEmail(raw: unknown): Promise<string | null> {
  if (typeof raw !== "string" || !SIGN_IN_LINK.test(raw)) return null;
  const [row] = await sql<{ email: string }[]>`
    select s.email from sign_in_links l join subscribers s on s.id = l.subscriber_id
    where l.hash = ${linkHash(raw)} and l.expires_at > now()`;
  return row?.email ?? null;
}

/** A new sign-in link for the subscriber (only its hash is stored); their expired ones are cleared. */
export async function createSignInLink(subscriberId: number): Promise<string> {
  const raw = randomBytes(32).toString("hex");
  await sql`delete from sign_in_links where subscriber_id = ${subscriberId} and expires_at < now()`;
  await sql`
    insert into sign_in_links (hash, subscriber_id, expires_at)
    values (${linkHash(raw)}, ${subscriberId}, now() + make_interval(hours => ${SIGN_IN_LINK_HOURS}))`;
  return raw;
}

/**
 * The account a sign-in link opens (its account link, which the browser then remembers), or null when
 * the link is malformed, unknown or older than 24 hours. Not used up when opened: mail scanners open
 * links first, and the same email signs in a phone and a computer.
 */
export async function redeemSignInLink(raw: unknown): Promise<string | null> {
  if (typeof raw !== "string" || !SIGN_IN_LINK.test(raw)) return null;
  const [row] = await sql<{ manage_token: string }[]>`
    select s.manage_token from sign_in_links l join subscribers s on s.id = l.subscriber_id
    where l.hash = ${linkHash(raw)} and l.expires_at > now()`;
  return row?.manage_token ?? null;
}

/** Old sign-in links go (the daily clean-up): nothing is kept past its 24 hours plus a day. */
export async function forgetExpiredSignInLinks(): Promise<void> {
  await sql`delete from sign_in_links where expires_at < now() - interval '1 day'`;
}

/**
 * "Sign out on all devices": a new account link replaces the old one, so every browser signed in with
 * it, and every older email's link, stops working. The next email (an alert, or "Email me my account
 * link") carries the new one. Returns false when the link given isn't current.
 */
export async function replaceAccountLink(currentLink: string): Promise<boolean> {
  if (!isManageToken(currentLink)) return false;
  // Sign-in links not yet used go too: otherwise one could sign a browser back in for up to 24 hours.
  const rows = await sql`
    with u as (update subscribers set manage_token = ${newManageToken()} where manage_token = ${currentLink} returning id),
    gone as (delete from sign_in_links where subscriber_id in (select id from u))
    select id from u`;
  return rows.length === 1;
}
