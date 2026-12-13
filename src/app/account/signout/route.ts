import { NextResponse, type NextRequest } from "next/server";
import { replaceAccountLink } from "@/lib/account";
import { ACCOUNT_COOKIE, forgetAccount } from "@/lib/account-session";

/**
 * The account page's sign-out buttons (form POSTs). "Sign out" forgets the account in this browser.
 * "Sign out on all devices" (everywhere=1) also replaces the account link, so every other browser and
 * every older email's link stops working (the way to cut off a forwarded or shared link). The cookie is
 * SameSite=Lax, so another site's form can't send it: nobody can sign someone out from elsewhere.
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const everywhere = form?.get("everywhere") === "1";
  if (everywhere) await replaceAccountLink(request.cookies.get(ACCOUNT_COOKIE)?.value ?? "");
  const res = NextResponse.redirect(new URL(everywhere ? "/account/login?signedout=all" : "/", request.url), 303);
  forgetAccount(res.cookies);
  return res;
}
