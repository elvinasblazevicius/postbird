import { NextResponse, type NextRequest } from "next/server";
import { redeemSignInLink } from "@/lib/account";
import { rememberAccount } from "@/lib/account-session";
import { RETURN_COOKIE, safeReturnPath } from "@/lib/return-to";

/**
 * The emailed sign-in link (sendAccountLink): for 24 hours it signs in whichever browser opens it, which
 * then remembers the account as before. It goes back to the page the visitor asked from (pb_return, set
 * by the sign-in form), or to the account page. An old or unknown link goes to the sign-in page, which
 * says so. The link itself never reaches another site: this answers with a redirect only.
 */
export async function GET(request: NextRequest) {
  const link = await redeemSignInLink(request.nextUrl.searchParams.get("k")).catch((e: Error) => {
    console.error("sign-in link failed", e.message);
    return undefined;
  });
  if (link === undefined) return NextResponse.redirect(new URL("/account/login?signin=error", request.url), 303);
  if (!link) return NextResponse.redirect(new URL("/account/login?signin=expired", request.url), 303);
  const back = safeReturnPath(request.cookies.get(RETURN_COOKIE)?.value);
  const res = NextResponse.redirect(new URL(back ?? "/account", request.url), 303);
  rememberAccount(res.cookies, link, request.nextUrl.protocol === "https:");
  if (back) res.cookies.delete(RETURN_COOKIE);
  res.headers.set("cache-control", "no-store");
  res.headers.set("referrer-policy", "no-referrer");
  return res;
}
