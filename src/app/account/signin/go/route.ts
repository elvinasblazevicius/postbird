import { NextResponse, type NextRequest } from "next/server";
import { redeemSignInLink } from "@/lib/account";
import { rememberAccount } from "@/lib/account-session";
import { RETURN_COOKIE, safeReturnPath } from "@/lib/return-to";

/**
 * "Continue" on the sign-in page (/account/signin, from the emailed link): signs this browser in. A form
 * POST from this site only, so opening the link (mail scanners do) signs nothing in, and another site
 * can't sign a visitor into someone else's account. It goes back to the page the visitor asked from
 * (pb_return, set by the sign-in form) or to the account page; an old link goes to the sign-in page.
 */
export async function POST(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData().catch(() => null);
  const link = await redeemSignInLink(form?.get("k")).catch((e: Error) => {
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
  return res;
}
