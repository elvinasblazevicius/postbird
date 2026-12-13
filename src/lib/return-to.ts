/**
 * "Return to where you were" after signing in. The sign-in form stores the page the visitor came from
 * in a short-lived cookie (RETURN_COOKIE); when the emailed link is opened in the same browser, the
 * proxy passes it on (RETURN_HEADER) and the account page sends them back there. Opened in another
 * browser (a mail app's own browser, say), they land on the account page as before.
 */
export const RETURN_COOKIE = "pb_return";
export const RETURN_HEADER = "x-pb-return";
/** An hour: long enough to open the email, short enough not to surprise someone later. */
export const RETURN_MAX_AGE = 3600;

/**
 * A path on this site to send someone back to, or null. Only plain same-site paths count: no other
 * host ("//x", "/\x"), no control characters, nothing under /account, /admin or /api. Pure, so tested.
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
  if (/^\/(account|admin|api)(\/|$)/.test(path) || u.searchParams.has("t")) return null;
  return u.pathname + u.search + u.hash;
}
