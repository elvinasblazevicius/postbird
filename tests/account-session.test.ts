import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { POST as signOut } from "@/app/account/signout/route";
import { ACCOUNT_COOKIE, SIGNED_IN_MARK } from "@/lib/account-session";

const T = "a".repeat(64);

describe("remembered account link", () => {
  it("opening the emailed link remembers the account in this browser", () => {
    const res = proxy(new NextRequest(`https://x.test/account?t=${T}`));
    expect(res.headers.get("x-middleware-next")).toBe("1");
    const acct = res.cookies.get(ACCOUNT_COOKIE);
    expect(acct?.value).toBe(T);
    expect(acct?.httpOnly).toBe(true);
    expect(acct?.secure).toBe(true);
    expect(res.cookies.get(SIGNED_IN_MARK)?.value).toBe("1");
  });
  it("a malformed link remembers nothing", () => {
    const res = proxy(new NextRequest("https://x.test/account?t=nope"));
    expect(res.cookies.get(ACCOUNT_COOKIE)).toBeUndefined();
  });
  it("'Your account' opens with the remembered link", () => {
    for (const path of ["/account", "/account/matches"]) {
      const req = new NextRequest(`https://x.test${path}`, { headers: { cookie: `${ACCOUNT_COOKIE}=${T}` } });
      const res = proxy(req);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(`https://x.test${path}?t=${T}`);
    }
  });
  it("without a link or a remembered one, opens the sign-in page (not \"this link isn't valid\")", () => {
    const res = proxy(new NextRequest("https://x.test/account"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://x.test/account/login");
  });
  it("signing out forgets it", async () => {
    const res = await signOut(new NextRequest("https://x.test/account/signout", { method: "POST" }));
    expect(res.status).toBe(303);
    const set = res.headers.getSetCookie().join("\n");
    expect(set).toMatch(new RegExp(`${ACCOUNT_COOKIE}=;`));
    expect(set).toMatch(new RegExp(`${SIGNED_IN_MARK}=;`));
  });
});
