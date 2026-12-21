"use server";

/**
 * "Delete my account" on the account page. The same checks as the other account actions: the private account
 * link ("t", which the page has from this browser's sign-in cookie), a rate limit per connection, and the tick
 * box, which the browser already requires; this is the check that counts. The rules (a running paid plan is
 * canceled first, a free plan ends with the account) are in src/lib/delete-account.ts. No email is sent: the
 * account's other "can't be undone" steps (deleting the CV, signing out everywhere) send none either, and an
 * email would keep the address in the email service's logs after we said it was deleted.
 */
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { findByManageToken } from "@/lib/account";
import { forgetAccount } from "@/lib/account-session";
import { CANCEL_FIRST, CHECKOUT_PENDING, deleteAccount, TRY_AGAIN_SOON } from "@/lib/delete-account";
import { clientIp, safeRateLimit } from "@/lib/rate-limit";
import type { FormState } from "@/app/actions";

const SERVER_ERROR: FormState = { status: "error", message: "Something went wrong on our side. Please try again in a minute." };
const INVALID_LINK: FormState = { status: "error", message: "This browser is no longer signed in. Sign in again to continue." };

export async function deleteAccountAction(_prev: FormState, form: FormData): Promise<FormState> {
  if (form.get("confirm") !== "on") return { status: "error", message: "Tick the box to confirm, then press the button again." };
  const limit = await safeRateLimit(`delete-account:${clientIp(await headers())}`, 10, 3600);
  if (limit === "error") return SERVER_ERROR;
  if (limit === "limited") return { status: "error", message: "Too many attempts. Please try again later." };
  try {
    const acct = await findByManageToken(String(form.get("t") ?? ""));
    if (!acct) return INVALID_LINK;
    const outcome = await deleteAccount(acct.id, "member");
    if (outcome === "paid-plan") return { status: "error", message: CANCEL_FIRST };
    if (outcome === "checkout") return { status: "error", message: CHECKOUT_PENDING };
    if (outcome === "unavailable") return { status: "error", message: TRY_AGAIN_SOON };
    // "gone": deleted a moment ago (a second click); either way this browser is signed out below.
  } catch (e) {
    console.error("delete account failed", (e as Error).message);
    return SERVER_ERROR;
  }
  forgetAccount(await cookies());
  redirect("/account/deleted"); // outside try: redirect() works by throwing
}
