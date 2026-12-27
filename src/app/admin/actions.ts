"use server";

import { OPEN_DAY_ZONE } from "@/lib/open-day";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ALL_CATEGORIES } from "@/config/categories";
import { IMPORT_SETTINGS } from "@/config/import";
import { isBillingFlagKind } from "@/lib/billing/statuses";
import { ADMIN_COOKIE, checkPassword, createAdminSession, isAdminConfigured, revokeAllSessions, verifyAdminSession } from "@/lib/admin-auth";
import { sql, transaction } from "@/lib/db";
import { OWNER_COOKIE, OWNER_COOKIE_MAX_AGE } from "@/lib/owner";
import { batchKey, isEmailConfigured, sendBatch, sendEmail, type OutgoingEmail } from "@/lib/email";
import { confirmationEmail } from "@/lib/email-templates";
import { parseFeed } from "@/lib/feeds/parse";
import { clientIp, hashKey, safeRateLimit } from "@/lib/rate-limit";
import { absoluteUrl, parseId } from "@/lib/site";
import { requireAdmin } from "./guard";
import { claimPendingConfirmations, confirmationsWaiting, CONFIRMATION_RESEND_HOURS, releaseConfirmation } from "./confirmations";
import { signedOwnerValue } from "@/lib/owner-sign";
import siteConfig from "@site-config";

// The sync and digest modules (and the HTML sanitizer they pull in) are
// imported only inside the actions that need them, after the admin check, so
// the login page never depends on them.
const loadSync = () => import("@/lib/feeds/sync");

export type AdminState = { ok: boolean; message: string } | null;

/**
 * The tick box beside a button that can't be undone or that sends email (ConfirmTick in ./ui.tsx). The browser
 * already refuses to submit without it; this is the check that counts.
 */
const ticked = (form: FormData | undefined) => form?.get("confirm") === "on";
/** Back to Admin → Subscribers with a plain sentence for the owner (shown as written, hyphens and all). */
const subscribersNote = (message: string) => `/admin/subscribers?msg=${encodeURIComponent(message.slice(0, 300))}`;

// ── Auth ──
const LOCK_MINUTES = 15;
const MAX_FAILURES_PER_IP = 8; // per 15 minutes
// No limit across all connections: it would let anyone lock the owner out by
// guessing from many addresses. The per-connection limits, the delay and a
// long password are the protection.

export async function loginAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  if (!isAdminConfigured()) {
    return { ok: false, message: "Admin login isn't set up. Add ADMIN_PASSWORD (10+ characters) and CRON_SECRET (16+ characters) to the environment variables." };
  }
  await new Promise((r) => setTimeout(r, 400)); // slows down password guessing
  const ip = clientIp(await headers());
  // Stored as a salted hash, never the IP itself; rows are deleted after 24 hours.
  const who = hashKey(`admin-login|${ip}`);
  const locked = { ok: false, message: `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.` };
  // Fails closed: if the database can't be asked, nobody signs in (the limits couldn't be checked).
  const unavailable = { ok: false, message: "Sign-in isn't available right now. Please try again in a minute." };
  const limit = await safeRateLimit(`admin-login|${ip}`, 30, LOCK_MINUTES * 60);
  if (limit === "error") return unavailable;
  if (limit === "limited") return locked;
  const failures = await sql<{ mine: number }[]>`
    select count(*)::int as mine from admin_login_failures
    where who = ${who} and at > now() - make_interval(mins => ${LOCK_MINUTES})`.catch(() => null);
  if (!failures) return unavailable;
  if (failures[0].mine >= MAX_FAILURES_PER_IP) return locked;
  if (!checkPassword(String(form.get("password") ?? ""))) {
    await sql`insert into admin_login_failures (who) values (${who})`;
    await sql`delete from admin_login_failures where at < now() - interval '24 hours'`;
    return { ok: false, message: "That password isn't correct." };
  }
  const session = await createAdminSession();
  const jar = await cookies();
  jar.set(ADMIN_COOKIE, session.value, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: session.maxAge,
  });
  // This browser is the owner's from now on: its visits aren't counted (src/lib/owner.ts; the proxy renews it).
  jar.set(OWNER_COOKIE, signedOwnerValue(), { secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: OWNER_COOKIE_MAX_AGE });
  redirect("/admin");
}

/** Signing out ends every admin session (on every device). */
export async function logoutAction() {
  const jar = await cookies();
  // Only a signed-in admin may end all sessions; anyone else just loses their cookie.
  if (await verifyAdminSession(jar.get(ADMIN_COOKIE)?.value)) await revokeAllSessions();
  jar.delete(ADMIN_COOKIE);
  redirect("/admin/login");
}

// ── Feeds ──
const POLICIES = ["none", "excerpt", "full"] as const;

export async function addFeedAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requireAdmin();
  const url = String(form.get("url") ?? "").trim();
  const name = String(form.get("name") ?? "").trim().slice(0, 120) || "Untitled feed";
  const org = String(form.get("default_organization") ?? "").trim().slice(0, 120) || null;
  const policyRaw = String(form.get("content_policy") ?? IMPORT_SETTINGS.defaultContentPolicy);
  const policy = (POLICIES as readonly string[]).includes(policyRaw) ? policyRaw : "none";
  if (!/^https?:\/\/\S+$/i.test(url)) return { ok: false, message: "Enter a full feed address starting with https://" };

  // Check the feed before saving it, so typos are caught immediately.
  let note = "";
  try {
    const { fetchFeedText } = await loadSync();
    const parsed = parseFeed(await fetchFeedText(url, 7_000)); // stays within the host time limit
    note = ` It currently has ${parsed.items.length} items.`;
  } catch (e) {
    return { ok: false, message: `Couldn't read that feed: ${(e as Error).message}` };
  }
  const rows = await sql`
    insert into feeds (name, url, default_organization, content_policy) values (${name}, ${url}, ${org}, ${policy})
    on conflict (url) do nothing returning id`;
  revalidatePath("/admin/feeds");
  if (!rows.length) return { ok: false, message: "That feed is already in the list." };
  return { ok: true, message: `Feed added.${note} Press "Import now" to bring its vacancies in.` };
}

export async function updateFeedAction(form: FormData) {
  await requireAdmin();
  const id = parseId(form.get("id"));
  if (id === null) return;
  const policyRaw = String(form.get("content_policy") ?? "none");
  const policy = (POLICIES as readonly string[]).includes(policyRaw) ? policyRaw : "none";
  const active = form.get("is_active") === "on";
  await transaction(async (tx) => {
    await tx`
      update feeds set name = ${String(form.get("name") ?? "").trim().slice(0, 120) || "Untitled feed"},
        default_organization = ${String(form.get("default_organization") ?? "").trim().slice(0, 120) || null},
        content_policy = ${policy}, is_active = ${active}, updated_at = now()
      where id = ${id}`;
  });
  revalidatePath("/admin/feeds");
}

// A switched-off feed's listings are taken over by the next feed that still lists them, during the import
// (isPrimary in src/lib/feeds/sync.ts), not here: updating every listing took longer than a page request may.

export async function deleteFeedAction(form: FormData) {
  await requireAdmin();
  const id = parseId(form.get("id"));
  if (id === null || !ticked(form)) return;
  const [feed] = await sql<{ from_env: boolean; used: boolean }[]>`
    select from_env, exists (select 1 from job_sources s where s.feed_id = feeds.id) as used from feeds where id = ${id}`;
  if (!feed) return;
  await transaction(async (tx) => {
    if (feed.from_env || feed.used) {
      // From INOREADER_FEED_URLS it would come back on the next sync; with vacancies imported from it, deleting
      // it would also delete every vacancy's record of where it came from (job_sources). So it is switched off
      // instead: no longer read, its vacancies kept until they close.
      await tx`update feeds set is_active = false, updated_at = now() where id = ${id}`;
    } else {
      await tx`delete from feeds where id = ${id}`;
    }
  });
  revalidatePath("/admin/feeds");
}

// ── Sync ──
/**
 * Starts the full import on GitHub Actions (the scheduled workflow's "sync" task), which has no
 * time limit, instead of a website run that Netlify stops after about 10 seconds. Needs
 * GITHUB_DISPATCH_TOKEN (a fine-grained token for this repository with "Actions: Read and write")
 * and GITHUB_REPOSITORY ("owner/repo"); without them it falls back to the short website run.
 */
async function startGithubSync(): Promise<boolean> {
  const token = process.env.GITHUB_DISPATCH_TOKEN?.trim();
  const repo = process.env.GITHUB_REPOSITORY?.trim();
  if (!token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return false;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/scheduled.yml/dispatches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main", inputs: { task: "sync" } }),
      signal: AbortSignal.timeout(8_000),
    });
    return res.status === 204;
  } catch {
    return false;
  }
}

export async function syncNowAction(form: FormData): Promise<void> {
  await requireAdmin();
  if (!ticked(form)) redirect("/admin/imports?started=unticked");
  if (await startGithubSync()) {
    redirect("/admin/imports?started=github");
  }
  const { runSync } = await loadSync();
  const result = await runSync("manual");
  revalidatePath("/admin", "layout");
  redirect(`/admin/imports/${result.runId}`);
}

// ── Jobs ──
export async function setJobStatusAction(form: FormData) {
  await requireAdmin();
  const id = parseId(form.get("id"));
  if (id === null) return;
  const op = String(form.get("op"));
  // Removing hides the listing everywhere and keeps imports from bringing it back, so it needs its tick box; restoring doesn't.
  if (op === "remove" && !ticked(form)) return;
  if (op === "remove") {
    await sql`update jobs set status = 'removed', removed_reason = ${String(form.get("reason") ?? "").slice(0, 200) || "Removed by admin"}, updated_at = now() where id = ${id}`;
  } else if (op === "restore") {
    await sql`
      update jobs set status = case when deadline is not null and deadline < (now() at time zone ${OPEN_DAY_ZONE})::date then 'expired' else 'active' end,
        removed_reason = null, updated_at = now()
      where id = ${id} and status = 'removed'`;
  }
  revalidatePath("/admin/jobs");
}

export async function setJobCategoryAction(form: FormData) {
  await requireAdmin();
  const id = parseId(form.get("id"));
  if (id === null) return;
  const cat = String(form.get("category"));
  if (!ALL_CATEGORIES.some((c) => c.slug === cat)) return;
  await sql`update jobs set category = ${cat}, category_locked = true, updated_at = now() where id = ${id}`;
  revalidatePath("/admin/jobs");
}

// ── Subscribers ──
/** Sends one test email to the site's contact address and shows Resend's answer on the overview. */
export async function sendTestEmailAction(): Promise<void> {
  await requireAdmin();
  const to = siteConfig.contactEmail;
  const res = await sendEmail({
    to,
    subject: `${siteConfig.name} test email`,
    text: `This is a test email from the ${siteConfig.name} admin overview. If you can read it, sending works.`,
    html: `<p>This is a test email from the ${siteConfig.name} admin overview. If you can read it, sending works.</p>`,
  });
  const result = res.ok ? `sent to ${to}` : `not sent: ${res.error ?? "unknown error"}`;
  redirect(`/admin?email=${encodeURIComponent(result.slice(0, 200))}`);
}

/**
 * "Send confirmation emails to unconfirmed sign-ups": needs its tick box, and an address is emailed at most once
 * in CONFIRMATION_RESEND_HOURS however often the button is pressed (./confirmations.ts).
 */
export async function resendConfirmationsAction(form: FormData): Promise<void> {
  await requireAdmin();
  if (!isEmailConfigured()) redirect("/admin/subscribers?msg=email-not-configured");
  if (!ticked(form)) redirect(subscribersNote("Tick the box to confirm, then click again."));
  // Claim the rows first (confirm_sent_at), so a second click at the same time can't send them too.
  const pending = await claimPendingConfirmations();
  let sent = 0, failed = 0;
  if (pending.length) {
    // One key per batch from each message's key (subscriber and day): a repeated request the same day can't send twice.
    const day = new Date().toISOString().slice(0, 10);
    const msgs: OutgoingEmail[] = pending.map((p) => ({
      to: p.email,
      ...confirmationEmail({ confirmUrl: absoluteUrl(`/alerts/confirm?token=${encodeURIComponent(p.confirm_token)}`), waitlist: p.premium_waitlist, alerts: p.wants_alerts }),
      idempotencyKey: `confirm-resend:${p.id}:${day}`,
    }));
    const res = await sendBatch(msgs, () => batchKey("confirm-resend", pending.map((p) => `confirm-resend:${p.id}:${day}`)));
    sent = res.sent;
    failed = res.failed;
    // Not sent: give those rows back (their previous send time) for the next click.
    for (const [j, p] of pending.entries()) {
      if (!res.delivered[j]) await releaseConfirmation(p.id, p.prev_sent_at);
    }
  }
  const waiting = await confirmationsWaiting();
  const message = [
    `Confirmation emails: sent ${sent}${failed ? `, ${failed} not sent (try again later)` : ""}.`,
    waiting.due && !failed ? `${waiting.due} more can be sent: click again.` : "",
    waiting.recent ? `${waiting.recent} unconfirmed ${waiting.recent === 1 ? "address was" : "addresses were"} emailed in the last ${CONFIRMATION_RESEND_HOURS} hours and ${waiting.recent === 1 ? "isn't" : "aren't"} emailed again until then.` : "",
  ].filter(Boolean).join(" ");
  redirect(subscribersNote(message));
}

export async function sendDigestNowAction(form: FormData): Promise<void> {
  await requireAdmin();
  if (!ticked(form)) redirect(subscribersNote("Tick the box to confirm, then click again."));
  const { runDigest } = await import("@/lib/digest");
  // Any day of the week; still at most one weekly email per subscriber per week.
  const r = await runDigest({ force: true });
  redirect(subscribersNote(`Weekly email: ${r.status}. ${r.message ? r.message : `Sent ${r.sent} of ${r.recipients} (${r.empty} had no new matches).`}`));
}

/**
 * "Email the early-access list: alerts are open": the one email promised to
 * the early-access list (src/lib/billing/notices.ts → notifyWaitlist). Needs
 * the confirmation tick box; sends up to 300 per click.
 */
export async function notifyWaitlistAction(form: FormData): Promise<void> {
  await requireAdmin();
  if (!isEmailConfigured()) redirect("/admin/subscribers?msg=email-not-configured");
  if (form.get("confirm") !== "on") redirect(subscribersNote("Tick the box to confirm, then click again."));
  const { notifyWaitlist } = await import("@/lib/billing/notices");
  const r = await notifyWaitlist();
  redirect(subscribersNote(`Early access email: ${r.message}`));
}

// ── Billing ──
export type SelfCheckState = { checked: boolean; items: { name: string; ok: boolean; detail: string }[] };

/**
 * "Billing self-check": harmless reads with the Stripe key (the monthly
 * price and one customer) that show which permission is missing, if any.
 */
export async function billingSelfCheckAction(): Promise<SelfCheckState> {
  await requireAdmin();
  const { billingSelfCheck } = await import("@/lib/billing/stripe");
  const { STRIPE_PRICE_MONTHLY } = await import("@/lib/billing/live");
  return { checked: true, items: await billingSelfCheck(STRIPE_PRICE_MONTHLY) };
}

export type MetaCheckState = { ok: boolean; detail: string; code?: string } | null;

/** "Meta check": one test page view to the Conversions API with the code from Events Manager → Test events. */
export async function metaCheckAction(_prev: MetaCheckState, form: FormData): Promise<MetaCheckState> {
  await requireAdmin();
  const { metaCapiCheck } = await import("@/lib/meta-capi");
  const h = await headers();
  const code = String(form.get("code") ?? "").trim().slice(0, 40);
  return { ...(await metaCapiCheck(code, { ip: clientIp(h), ua: h.get("user-agent") })), code };
}

/** Marks a billing flag (Admin → Overview) as dealt with. */
export async function resolveBillingFlagAction(form: FormData): Promise<void> {
  await requireAdmin();
  const subscriptionId = String(form.get("subscription_id") ?? "").slice(0, 100);
  const kind = String(form.get("kind") ?? "");
  const { SUB_ID_RE } = await import("@/lib/billing/stripe");
  if (SUB_ID_RE.test(subscriptionId) && isBillingFlagKind(kind)) {
    // A cancel the daily job still retries can't be marked dealt with (the admin shows "Cancel still pending").
    const { pendingCancels } = await import("@/lib/billing/subscriptions");
    const pending = await pendingCancels({ only: [subscriptionId] });
    if (!pending.some((p) => p.kind === kind)) {
      await sql`update billing_flags set resolved_at = now(), updated_at = now() where subscription_id = ${subscriptionId} and kind = ${kind} and resolved_at is null`;
    }
  }
  revalidatePath("/admin");
  redirect("/admin");
}

/** Marks an unexpected error (Admin → Overview → Errors to look at) as dealt with. */
export async function resolveOpsEventAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = parseId(String(form.get("id") ?? ""));
  if (id) {
    const { resolveOpsEvent } = await import("@/lib/ops-events");
    await resolveOpsEvent(id);
  }
  revalidatePath("/admin");
  redirect("/admin");
}

/** Admin → Overview: every error the list showed, at once; one that arrived since stays (kept 90 days, as single ones are). */
export async function resolveAllOpsEventsAction(form: FormData): Promise<void> {
  await requireAdmin();
  const ids = String(form.get("ids") ?? "").split(",").map((v) => parseId(v)).filter((v): v is number => !!v).slice(0, 100);
  const { resolveOpsEvents } = await import("@/lib/ops-events");
  if (ids.length) await resolveOpsEvents(ids);
  revalidatePath("/admin");
  redirect("/admin");
}

/** Admin → Feedback: a message held back as suspected spam is a real one (it isn't emailed any more, only listed with the others). */
export async function notSpamAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = Number(form.get("id"));
  if (Number.isInteger(id) && id > 0) await sql`update feedback set spam = false where id = ${id}`;
  revalidatePath("/admin/feedback");
}

/** Admin → Feedback: shows a shared experience on the site (only one its author agreed to have quoted), or hides it again. */
export async function approveTestimonialAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = parseId(String(form.get("id") ?? ""));
  const show = form.get("show") === "1";
  if (id) {
    await sql`update feedback set approved_at = ${show ? sql`now()` : sql`null`}
               where id = ${id} and kind = 'testimonial' and (quote_ok or ${!show})`;
  }
  revalidatePath("/admin/feedback");
  revalidatePath("/pricing");
  revalidatePath("/");
}

/**
 * Admin → Subscribers: cancels a subscriber's plan in Stripe when they ask by email. "period": at
 * the end of the current period or free trial (no further charge); "now": at once. Stripe's
 * webhook then updates the subscriber. A subscription Stripe doesn't know (404, e.g. one made in
 * Stripe's test mode before payments went live) is marked as ended here instead.
 */
export async function adminCancelPlanAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = parseId(form.get("id"));
  const when = form.get("when") === "now" ? "immediately" : "next_billing_period";
  if (id === null || form.get("confirm") !== "on") redirect(subscribersNote("Tick the box to confirm the cancellation."));
  const [s] = await sql<{ paddle_subscription_id: string | null; billing_status: string | null }[]>`
    select paddle_subscription_id, billing_status from subscribers where id = ${id}`;
  if (!s?.paddle_subscription_id) redirect(subscribersNote("This subscriber has no Stripe subscription."));
  const { cancelSubscription, StripeApiError } = await import("@/lib/billing/stripe");
  let msg: string;
  try {
    await cancelSubscription(s.paddle_subscription_id, when);
    msg = when === "immediately" ? "Plan canceled now in Stripe." : "Plan set to end at the end of its period in Stripe: no further charge.";
  } catch (e) {
    if (e instanceof StripeApiError && e.status === 404) {
      await sql`update subscribers set billing_status = 'canceled', canceled_at = coalesce(canceled_at, now()) where id = ${id}`;
      msg = "Stripe doesn't know this subscription (made in test mode?): marked as ended here.";
    } else {
      console.error("admin cancel failed", (e as Error).message);
      msg = `Cancel failed: ${(e as Error).message.replace(/\s+/g, " ").slice(0, 80)}`;
    }
  }
  revalidatePath("/admin/subscribers");
  redirect(subscribersNote(msg));
}

/**
 * A plan given for free (to family, a friend, a partner): Premium (daily alerts, reminders, CV matching) with
 * nothing charged, until you end it (migration 037). An address not yet confirmed gets the normal
 * confirmation email first, so the person agrees to the emails themselves, and the email about the
 * free plan (with their account link) once they confirm; a confirmed one gets that email at once. Not for someone with a running paid plan (cancel that first).
 */
export async function giftPlanAction(form: FormData): Promise<void> {
  await requireAdmin();
  const { normalizeEmail, signup } = await import("@/lib/subscribers");
  const email = normalizeEmail(String(form.get("email") ?? ""));
  if (!email || form.get("confirm") !== "on") redirect(subscribersNote("Enter the address and tick the box."));
  type Row = { id: number; status: string; billing_status: string | null; plan_gift: boolean; paddle_subscription_id: string | null };
  const find = () => sql<Row[]>`select id::int as id, status, billing_status, plan_gift, paddle_subscription_id from subscribers where email = ${email}`;
  let [s] = await find();
  const { isLiveStatus } = await import("@/lib/billing/statuses");
  if (s && isLiveStatus(s.billing_status) && !s.plan_gift && s.paddle_subscription_id) {
    redirect(subscribersNote("They already have a paid plan: cancel it first, then give the free plan."));
  }
  const confirmed = s?.status === "confirmed";
  if (!confirmed) {
    await signup({ email, kind: "alerts", source: "gift" });
    [s] = await find();
  }
  if (!s) redirect(subscribersNote("Couldn't add that address."));
  await sql`
    update subscribers set plan_gift = true, billing_status = 'active', plan = 'premium', cancel_at = null, canceled_at = null, plan_started_at = now(),
      -- A free plan given now keeps the account: a deletion asked for earlier (when a plan ends) is called off.
      delete_requested_at = null, delete_requested_by = null
    where id = ${s.id}`;
  // Someone new: the free-plan email goes out once they confirm (src/app/actions.ts). Someone confirmed: now.
  let msg = "Free plan given: they confirm their address first, then get an email about the free plan.";
  if (confirmed) {
    const { sendAccountLink } = await import("@/lib/account");
    msg = (await sendAccountLink(email, "gift")) ? "Free plan given: an email about it, with their account link, was sent to them." : "Free plan given (the email about it couldn't be sent).";
  }
  revalidatePath("/admin/subscribers");
  redirect(subscribersNote(msg));
}

/** Ends a free plan: back to the free weekly email (their extra searches stay saved but only the first is used). */
export async function endGiftPlanAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = parseId(form.get("id"));
  if (id === null || form.get("confirm") !== "on") redirect(subscribersNote("Tick the box to end the free plan."));
  // canceled_at: the CV is kept 30 days from now, as the privacy page says (purgeStaleSubscribers).
  await sql`update subscribers set plan_gift = false, billing_status = 'none', plan = 'free', canceled_at = now() where id = ${id} and plan_gift and paddle_subscription_id is null`;
  revalidatePath("/admin/subscribers");
  redirect(subscribersNote("Free plan ended."));
}

/**
 * Admin → Subscribers: deletes an account and everything kept with it, when someone asks by email (members can
 * also do it themselves on their account page). The rules are the member's (src/lib/delete-account.ts): a
 * running paid plan is canceled in Stripe first (Cancel plan, or the Stripe dashboard); a free plan given here
 * ends with the account.
 */
export async function adminDeleteAccountAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = parseId(form.get("id"));
  if (id === null || !ticked(form)) redirect(subscribersNote("Tick the box to delete the account."));
  const { deleteAccount } = await import("@/lib/delete-account");
  const outcome = await deleteAccount(id, "admin");
  revalidatePath("/admin/subscribers");
  redirect(subscribersNote(
    outcome === "paid-plan" ? "Not deleted: their paid plan is still running. Cancel it first (Cancel plan here, or in Stripe); once it has ended, delete the account."
    : outcome === "checkout" ? "Not deleted: a checkout is open or just finished (its plan may be starting). Try again in a few minutes."
    : outcome === "unavailable" ? "Not deleted: Stripe couldn't be asked to close an open payment page. Try again in a minute."
    : outcome === "gone" ? "That account was already deleted."
    : "Account deleted, with its alerts, saved jobs, CV and settings.",
  ));
}

/**
 * Admin → Subscribers: "Delete when the plan ends", for someone with a running paid plan who asked by email to have
 * their account deleted. The plan is set to end at the end of its period in Stripe (no further charge) and the daily
 * job deletes the account once it has ended (deleteWhenPlanEnds in src/lib/delete-account.ts). Refunds are made in
 * the Stripe dashboard.
 */
export async function adminDeleteWhenPlanEndsAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = parseId(form.get("id"));
  if (id === null || !ticked(form)) redirect(subscribersNote("Tick the box to confirm, then click again."));
  const { deleteWhenPlanEnds } = await import("@/lib/delete-account");
  const { formatDate } = await import("@/lib/site");
  const r = await deleteWhenPlanEnds(id, "admin");
  revalidatePath("/admin/subscribers");
  redirect(subscribersNote(
    r.outcome === "scheduled" ? `Plan set to end${r.endsAt ? ` on ${formatDate(r.endsAt)}` : ""} with no further charge; the account is deleted when it ends.`
    : r.outcome === "no-plan" ? "They have no running paid plan: delete the account now instead."
    : r.outcome === "unavailable" ? "Not changed: Stripe couldn't be asked to cancel the plan. Try again in a minute."
    : "That account was already deleted.",
  ));
}

/** Admin → Subscribers: takes back "Delete when the plan ends" (the plan stays set to end). */
export async function adminKeepAccountAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = parseId(form.get("id"));
  if (id === null) redirect(subscribersNote("Unknown subscriber."));
  const { keepAccount } = await import("@/lib/delete-account");
  const kept = await keepAccount(id);
  revalidatePath("/admin/subscribers");
  redirect(subscribersNote(kept ? "The account is kept. The plan still ends as set." : "That account wasn't set to be deleted."));
}
