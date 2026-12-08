import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyOwner, ownerNoticeEmail } from "@/lib/owner-notify";
import * as email from "@/lib/email";

describe("owner notices", () => {
  afterEach(() => { vi.restoreAllMocks(); delete process.env.OWNER_NOTIFY_EMAIL; });

  it("says what happened, who, which plan and where they came from", () => {
    const m = ownerNoticeEmail({ kind: "trial_started", email: "a@example.org", plan: "quarter", source: "facebook / winter" }, "owner@example.org", new Date("2026-12-08T03:04:00Z"));
    expect(m.to).toBe("owner@example.org");
    expect(m.subject).toBe("193 Flags: New Premium trial");
    expect(m.text).toContain("Email: a@example.org");
    expect(m.text).toContain("Plan: 3 months");
    expect(m.text).toContain("Came from: facebook / winter");
    expect(m.text).toContain("2026-12-08 03:04 UTC");
    expect(ownerNoticeEmail({ kind: "free_signup", email: "<b>@x.org", weekly: true }, "o@x.org").html).toContain("&lt;b&gt;@x.org");
  });

  it("sends nothing without the Netlify setting, and never throws", async () => {
    const send = vi.spyOn(email, "sendEmail").mockRejectedValue(new Error("down"));
    await notifyOwner({ kind: "canceled", email: "a@example.org" });
    expect(send).not.toHaveBeenCalled();
    process.env.OWNER_NOTIFY_EMAIL = "owner@example.org";
    await expect(notifyOwner({ kind: "canceled", email: "a@example.org" })).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
  });
});
