import { describe, expect, it } from "vitest";
import { isOwnerCookie } from "@/lib/owner";

describe("the owner's own visits", () => {
  it("recognises the owner marker among other cookies, and nothing else", () => {
    expect(isOwnerCookie("pb_owner=1")).toBe(true);
    expect(isOwnerCookie("a=b; pb_owner=1; c=d")).toBe(true);
    expect(isOwnerCookie("xpb_owner=1")).toBe(false);
    expect(isOwnerCookie("pb_owner=0")).toBe(false);
    expect(isOwnerCookie("pb_owner=12")).toBe(false);
    expect(isOwnerCookie(null)).toBe(false);
    expect(isOwnerCookie("pb_owner=1.0123456789abcdef0123456789abcdef")).toBe(true);
  });

  it("trusts only the signed marker on the server", async () => {
    process.env.ANALYTICS_SALT = "test-salt-for-owner-marker";
    const { signedOwnerValue, isVerifiedOwner } = await import("@/lib/owner-sign");
    const good = signedOwnerValue();
    expect(good).toMatch(/^1\.[0-9a-f]{32}$/);
    expect(isVerifiedOwner(`a=b; pb_owner=${good}`)).toBe(true);
    expect(isVerifiedOwner("pb_owner=1")).toBe(false);
    expect(isVerifiedOwner("pb_owner=1.0123456789abcdef0123456789abcdef")).toBe(false);
    expect(isVerifiedOwner(null)).toBe(false);
  });
});

describe("one code per internet connection", () => {
  it("groups IPv6 devices on one network and keeps IPv4 addresses whole", async () => {
    const { networkOf } = await import("@/lib/analytics");
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("2001:db8:85a3:1:aaaa::1")).toBe("2001:db8:85a3:1::/64");
    expect(networkOf("2001:0db8:85a3:0001:bbbb:cccc:dddd:eeee")).toBe("2001:db8:85a3:1::/64");
    expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(networkOf("2001:db8:85a3:2::1")).not.toBe(networkOf("2001:db8:85a3:1::1"));
  });
});
