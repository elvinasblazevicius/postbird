/**
 * The site owner's browsers: any browser that opened the admin pages carries this cookie (set at sign-in
 * and renewed by src/proxy.ts on every admin page; browsers keep it about 400 days at most), and nothing it does is counted in the visit figures
 * (src/lib/analytics.ts recordEvent, src/components/tracking.tsx). Not httpOnly, so the page's
 * script can see it and send nothing at all. No dependencies, so the proxy and the browser can use it.
 */
export const OWNER_COOKIE = "pb_owner";
export const OWNER_COOKIE_MAX_AGE = 2 * 365 * 24 * 3600;

// "1" (older browsers) or "1." and a signature (src/lib/owner-sign.ts, which the server checks).
const OWNER_RE = new RegExp(`(?:^|;\\s*)${OWNER_COOKIE}=1(?:\\.[0-9a-f]{32})?(?:;|$)`);

/** Whether a Cookie header (or document.cookie) carries the owner marker (unchecked: enough for the browser to send nothing). */
export function isOwnerCookie(cookies: string | null | undefined): boolean {
  return Boolean(cookies && OWNER_RE.test(cookies));
}
