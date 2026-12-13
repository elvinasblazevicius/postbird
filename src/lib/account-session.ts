/**
 * "Remember me" for the account link. Opening a valid-looking account link (/account?t=…) stores
 * the token in an httpOnly cookie (ACCOUNT_COOKIE), so /account and /account/matches open without
 * the link afterwards (src/proxy.ts), and a readable mark (SIGNED_IN_MARK, no personal data) that
 * lets every page, cached or not, show "Your account" instead of "Sign in" (SIGNED_IN_SCRIPT sets
 * <html data-signed-in> before the page paints; globals.css swaps the links). Signing out, or a
 * token that no longer works (replaced by "Sign out on all devices"), removes both.
 */
export const ACCOUNT_COOKIE = "pb_acct";
export const SIGNED_IN_MARK = "pb_in";
export const ACCOUNT_COOKIE_MAX_AGE = 180 * 86_400;

export const SIGNED_IN_SCRIPT = `try{if(/(?:^|; )${SIGNED_IN_MARK}=1(?:;|$)/.test(document.cookie))document.documentElement.setAttribute("data-signed-in","")}catch(e){}`;

type CookieJar = { set: (name: string, value: string, opts: Record<string, unknown>) => unknown; delete: (name: string) => unknown };

export function rememberAccount(jar: CookieJar, token: string, secure: boolean) {
  const base = { maxAge: ACCOUNT_COOKIE_MAX_AGE, path: "/", sameSite: "lax", secure };
  jar.set(ACCOUNT_COOKIE, token, { ...base, httpOnly: true });
  jar.set(SIGNED_IN_MARK, "1", { ...base, httpOnly: false });
}

export function forgetAccount(jar: CookieJar) {
  jar.delete(ACCOUNT_COOKIE);
  jar.delete(SIGNED_IN_MARK);
}
