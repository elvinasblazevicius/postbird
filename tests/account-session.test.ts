import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { POST as signOut } from "@/app/account/signout/route";
import { ACCOUNT_COOKIE, SIGNED_IN_MARK } from "@/lib/account-session";
import { isSameSitePost } from "@/lib/same-site";

const T = "a".repeat(64);
const sameSite = { "sec-fetch-site": "same-origin" };

describe("the account pages and the sign-in cookie", () => {
  it("a token in the address never signs a browser in: it is dropped, and nothing is remembered", () => {
    for (const t of [T, "nope"]) {
      const res = proxy(new NextRequest(`https://x.test/account?t=${t}`));
      expect(res.status).toBe(307);
      // Signed out: straight to the sign-in page, which says older email links no longer sign in.
      expect(res.headers.get("location")).toBe("https://x.test/account/login?old=1");
      expect(res.cookies.get(ACCOUNT_COOKIE)).toBeUndefined();
      expect(res.cookies.get(SIGNED_IN_MARK)).toBeUndefined();
    }
    // Even with a signed-in browser, the token is taken out of the address.
    const res = proxy(new NextRequest(`https://x.test/account/matches?t=${T}`, { headers: { cookie: `${ACCOUNT_COOKIE}=${T}` } }));
    expect(res.headers.get("location")).toBe("https://x.test/account/matches");
  });
  it("a signed-in browser opens the account pages as they are (the page reads the cookie)", () => {
    for (const path of ["/account", "/account/matches"]) {
      const res = proxy(new NextRequest(`https://x.test${path}`, { headers: { cookie: `${ACCOUNT_COOKIE}=${T}` } }));
      expect(res.headers.get("x-middleware-next")).toBe("1");
      expect(res.headers.get("location")).toBeNull();
    }
  });
  it("a browser that isn't signed in goes to the sign-in page, and back to the CV matches when it was going there", () => {
    expect(proxy(new NextRequest("https://x.test/account")).headers.get("location")).toBe("https://x.test/account/login");
    expect(proxy(new NextRequest("https://x.test/account/matches")).headers.get("location")).toBe("https://x.test/account/login?next=/account/matches");
    expect(proxy(new NextRequest("https://x.test/account", { headers: { cookie: `${ACCOUNT_COOKIE}=not-a-token` } })).headers.get("location")).toBe("https://x.test/account/login");
  });
  it("signing out forgets it", async () => {
    const res = await signOut(new NextRequest("https://x.test/account/signout", { method: "POST", headers: sameSite }));
    expect(res.status).toBe(303);
    // To the sign-in page, which says "You're signed out".
    expect(res.headers.get("location")).toBe("https://x.test/account/login?signedout=1");
    const set = res.headers.getSetCookie().join("\n");
    expect(set).toMatch(new RegExp(`${ACCOUNT_COOKIE}=;`));
    expect(set).toMatch(new RegExp(`${SIGNED_IN_MARK}=;`));
  });
  it("a sign-out form on another site is refused", async () => {
    const cross = await signOut(new NextRequest("https://x.test/account/signout", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }));
    expect(cross.status).toBe(403);
    const none = await signOut(new NextRequest("https://x.test/account/signout", { method: "POST" }));
    expect(none.status).toBe(403);
  });
});

describe("isSameSitePost", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it("trusts Sec-Fetch-Site when the browser sends it", () => {
    expect(isSameSitePost(h({ "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(isSameSitePost(h({ "sec-fetch-site": "same-site" }))).toBe(false);
    expect(isSameSitePost(h({ "sec-fetch-site": "cross-site", origin: "https://x.test", host: "x.test" }))).toBe(false);
  });
  it("without it, the Origin must be this host; with neither, refused", () => {
    expect(isSameSitePost(h({ origin: "https://x.test", host: "x.test" }))).toBe(true);
    expect(isSameSitePost(h({ origin: "https://evil.test", host: "x.test" }))).toBe(false);
    expect(isSameSitePost(h({ origin: "null", host: "x.test" }))).toBe(false);
    expect(isSameSitePost(h({ host: "x.test" }))).toBe(false);
  });
});
