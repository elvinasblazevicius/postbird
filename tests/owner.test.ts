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
  });
});
