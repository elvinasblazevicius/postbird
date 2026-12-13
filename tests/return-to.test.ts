import { describe, expect, it } from "vitest";
import { safeReturnPath } from "@/lib/return-to";

describe("where sign-in sends someone back", () => {
  it("accepts plain pages on this site, with their query", () => {
    expect(safeReturnPath("/jobs?q=crime&where=asia")).toBe("/jobs?q=crime&where=asia");
    expect(safeReturnPath("/jobs/data-analyst-unicef-123")).toBe("/jobs/data-analyst-unicef-123");
    expect(safeReturnPath("/saved")).toBe("/saved");
  });
  it("refuses other hosts and odd values", () => {
    for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "jobs", "", "/jobs\n", null, 7, "/" + "a".repeat(400)]) {
      expect(safeReturnPath(bad)).toBeNull();
    }
  });
  it("refuses the account, admin and API pages", () => {
    for (const bad of ["/account", "/account/login?next=/x", "/admin", "/api/saved-jobs"]) expect(safeReturnPath(bad)).toBeNull();
    expect(safeReturnPath("/accountants")).toBe("/accountants");
    // The one exception: the CV matches page (an alert email's link opened signed out), always as the plain path.
    expect(safeReturnPath("/account/matches")).toBe("/account/matches");
    expect(safeReturnPath("/account/matches?x=1")).toBe("/account/matches");
    expect(safeReturnPath("/account/matches/more")).toBeNull();
    expect(safeReturnPath("/account/matches?t=" + "a".repeat(64))).toBeNull();
  });
  it("sees through dot-segments and encoding, as the browser will", () => {
    for (const bad of ["/jobs/../account?t=" + "a".repeat(64), "/%2e%2e/account", "/./account", "/.%2E/account", "/jobs/%2e%2e/admin", "/%2Fevil.example", "/jobs?t=abc"]) {
      expect(safeReturnPath(bad)).toBeNull();
    }
  });
});
