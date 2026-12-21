import { NextResponse, type NextRequest } from "next/server";
import { replaceAccountLink } from "@/lib/account";
import { ACCOUNT_COOKIE, forgetAccount } from "@/lib/account-session";
import { isSameSitePost } from "@/lib/same-site";

/**
 * The account page's sign-out buttons (form POSTs). "Sign out" forgets the account in this browser.
 * "Sign out on all devices" (everywhere=1) also replaces the account link (the page's own, sent with the
 * form, or this browser's remembered one), so every other browser and every older email's link stops
 * working: the way to cut off a forwarded or shared link. Another site's form can't do it: it doesn't
 * have the link, and the cookie is SameSite=Lax.
 */
export async function POST(request: NextRequest) {
  // Only this site's own buttons: a form on another site can't sign anyone out.
  if (!isSameSitePost(request.headers)) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData().catch(() => null);
  if (form?.get("everywhere") === "1") {
    const link = String(form.get("t") ?? "") || (request.cookies.get(ACCOUNT_COOKIE)?.value ?? "");
    const done = await replaceAccountLink(link).catch((e: Error) => {
      console.error("sign out everywhere failed", e.message);
      return false;
    });
    // Not replaced (a stale link, or the database unreachable): say so, and keep this browser as it was.
    if (!done) return NextResponse.redirect(new URL("/account/login?signedout=failed", request.url), 303);
    const res = NextResponse.redirect(new URL("/account/login?signedout=all", request.url), 303);
    forgetAccount(res.cookies);
    return res;
  }
  // To the sign-in page, which says "You're signed out" (SignedOutAllNote), so the click visibly did something.
  const res = NextResponse.redirect(new URL("/account/login?signedout=1", request.url), 303);
  forgetAccount(res.cookies);
  return res;
}
