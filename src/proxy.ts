import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, verifySessionValue } from "@/lib/admin-auth";
import { OWNER_COOKIE, OWNER_COOKIE_MAX_AGE } from "@/lib/owner";
import { signedOwnerValue } from "@/lib/owner-sign";
import { ACCOUNT_COOKIE, rememberAccount } from "@/lib/account-session";
import { RETURN_COOKIE, RETURN_HEADER, safeReturnPath } from "@/lib/return-to";

const ACCOUNT_PAGES = ["/account", "/account/matches"];
const TOKEN = /^[0-9a-f]{64}$/;

/**
 * Whether a request path's percent-encoding is valid ("/jobs/%ZZ" is not).
 * Next.js answers a malformed one on a dynamic route with a 500; the proxy
 * answers 400 instead. Pure, so it is unit-tested.
 */
export function isDecodablePath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

/**
 * Remembers a subscriber's account in this browser (src/lib/account-session.ts), keeps /admin behind the admin login (and marks a signed-in browser as the owner's, so its
 * visits aren't counted), and answers 400 for a path with
 * malformed percent-encoding. The matcher below only sends it /admin and
 * paths that contain a "%", so ordinary pages (including the CDN-cached
 * public ones) and static files never run it.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!isDecodablePath(pathname)) {
    return new NextResponse("Bad request: the address is not valid.", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  if (ACCOUNT_PAGES.includes(pathname)) {
    const t = request.nextUrl.searchParams.get("t") ?? "";
    // The emailed link: this browser remembers the account (the page itself checks the token).
    if (TOKEN.test(t)) {
      // Signed in from another page in this browser: the account page sends them back there (once).
      const headers = new Headers(request.headers);
      headers.delete(RETURN_HEADER);
      const back = pathname === "/account" ? safeReturnPath(request.cookies.get(RETURN_COOKIE)?.value) : null;
      if (back) headers.set(RETURN_HEADER, back);
      const res = NextResponse.next({ request: { headers } });
      rememberAccount(res.cookies, t, request.nextUrl.protocol === "https:");
      if (request.cookies.has(RETURN_COOKIE)) res.cookies.delete(RETURN_COOKIE);
      return res;
    }
    // "Your account" in the header: opens with the remembered link.
    const saved = request.cookies.get(ACCOUNT_COOKIE)?.value ?? "";
    if (!t && TOKEN.test(saved)) {
      const url = request.nextUrl.clone();
      url.searchParams.set("t", saved);
      return NextResponse.redirect(url);
    }
    // Not signed in on this browser (no link, none remembered): the sign-in page, not "this link isn't valid".
    if (!t) {
      const url = request.nextUrl.clone();
      url.pathname = "/account/login";
      url.search = "";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }
  if (pathname !== "/admin" && !pathname.startsWith("/admin/")) return NextResponse.next();
  if (pathname === "/admin/login") return NextResponse.next();
  if (!verifySessionValue(request.cookies.get(ADMIN_COOKIE)?.value)) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  // A browser signed in to the admin is the owner's: its visits aren't counted (src/lib/analytics.ts).
  const res = NextResponse.next();
  res.cookies.set(OWNER_COOKIE, signedOwnerValue(), { maxAge: OWNER_COOKIE_MAX_AGE, path: "/", sameSite: "lax", secure: request.nextUrl.protocol === "https:", httpOnly: false });
  return res;
}

export const config = {
  // Static files (/_next/static, /_next/image) are never matched; any other path with a "%" is, and the two account pages.
  matcher: ["/admin", "/admin/:path*", "/((?!_next/static/|_next/image).*%.*)", "/account", "/account/matches"],
};
