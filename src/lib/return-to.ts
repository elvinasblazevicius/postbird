/**
 * "Return to where you were" after signing in. The sign-in form stores the page the visitor came from
 * in a short-lived cookie (RETURN_COOKIE); when the emailed sign-in link is continued in the same
 * browser, "Continue" (src/app/account/signin/go/route.ts) sends them back there. Opened in another
 * browser (a mail app's own browser, say), they land on the account page as before.
 */
export const RETURN_COOKIE = "pb_return";
/** An hour: long enough to open the email, short enough not to surprise someone later. */
export const RETURN_MAX_AGE = 3600;

/**
 * A path on this site to send someone back to, or null. Only plain same-site paths count: no other
 * host ("//x", "/\x"), no control characters, nothing under /account (but the CV matches), /admin or /api. Pure, so tested.
 */
export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  // Checked as the browser will follow it: dot-segments resolved ("/jobs/../account" is /account) and
  // percent-encoding undone ("/%2e%2e/admin"), so no route back into the account, admin or API pages.
  const base = "https://x.invalid";
  let u: URL;
  let path: string;
  try {
    u = new URL(raw, base);
    path = decodeURIComponent(u.pathname).toLowerCase();
  } catch {
    return null;
  }
  if (u.origin !== base || path.includes("\\") || path.startsWith("//")) return null;
  if (u.searchParams.has("t")) return null;
  // The one account page a sign-in may return to: the CV matches (an alert email's link, opened signed out).
  if (path === "/account/matches") return "/account/matches";
  if (/^\/(account|admin|api)(\/|$)/.test(path)) return null;
  return u.pathname + u.search + u.hash;
}
