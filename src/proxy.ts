import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, verifySessionValue } from "@/lib/admin-auth";
import { OWNER_COOKIE, OWNER_COOKIE_MAX_AGE } from "@/lib/owner";
import { signedOwnerValue } from "@/lib/owner-sign";
import { ACCOUNT_COOKIE } from "@/lib/account-session";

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
 * The lower-case form of a page address typed or linked with capitals ("/Pricing", "/JOBS"), or null
 * when it has none. Every page and slug of the site is lower case. Compared decoded, so the
 * capitals of percent-encoding ("%C3%A9") don't count. Pure, so it is unit-tested.
 */
export function lowerCasePath(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (pathname.startsWith("/_next/") || pathname.startsWith("/api/")) return null;
  const lower = decoded.toLowerCase();
  return lower === decoded ? null : lower;
}

/**
 * Sends an address with capitals to its lower-case form (permanently), sends a browser that isn't signed in from the account pages to the sign-in page (src/lib/account-session.ts), keeps /admin behind the admin login (and marks a signed-in browser as the owner's, so its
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
  const lower = lowerCasePath(pathname);
  if (lower) {
    const url = request.nextUrl.clone();
    url.pathname = lower;
    return NextResponse.redirect(url, 308);
  }
  if (ACCOUNT_PAGES.includes(pathname)) {
    // A token in the address never signs a browser in (only "Continue" on a sign-in link does, a form POST
    // from this site: src/app/account/signin/go/route.ts). Addresses from emails sent before sign-in links,
    // or made up by another site, lose it here and get the answer any signed-out browser gets.
    if (request.nextUrl.searchParams.has("t")) {
      const url = request.nextUrl.clone();
      url.searchParams.delete("t");
      // Not signed in: straight to the sign-in page, which says that links in older emails no longer sign in.
      if (!TOKEN.test(request.cookies.get(ACCOUNT_COOKIE)?.value ?? "")) {
        url.pathname = "/account/login";
        url.search = "?old=1";
      }
      return NextResponse.redirect(url);
    }
    // Signed in on this browser: the page reads the account from the cookie.
    if (TOKEN.test(request.cookies.get(ACCOUNT_COOKIE)?.value ?? "")) return NextResponse.next();
    // Not signed in: the sign-in page, which brings them back to the CV matches when that is where they were going.
    const url = request.nextUrl.clone();
    url.pathname = "/account/login";
    url.search = pathname === "/account/matches" ? "?next=/account/matches" : "";
    return NextResponse.redirect(url);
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
  // Static files (/_next/static, /_next/image) are never matched; any other path with a "%" is, and the two account pages,
  // and any page address with a capital letter (not /_next or /api), which is sent to its lower-case form.
  matcher: ["/admin", "/admin/:path*", "/((?!_next/static/|_next/image).*%.*)", "/account", "/account/matches", "/((?!_next/|api/)[^A-Z]*[A-Z].*)"],
};
