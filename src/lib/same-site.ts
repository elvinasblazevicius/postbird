/**
 * Whether a form POST came from this site's own pages. Browsers that send Sec-Fetch-Site say so directly;
 * older ones (Safari before 16.4) don't, but every browser sends Origin on a POST, which must then be this
 * host. A request with neither is refused: no real browser form sends that. Pure, so it is unit-tested.
 */
export function isSameSitePost(headers: { get(name: string): string | null }): boolean {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = headers.get("origin");
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
