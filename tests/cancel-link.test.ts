/**
 * "Cancel plan" on the account page: createCancelSession asks Stripe for a customer portal session
 * that opens on cancelling the subscription (flow subscription_cancel) and returns its link, after
 * checking both ids; cancelPlanAction checks the account link, the plan, the API key, the rate
 * limit and the Stripe customer before anything is opened. Stripe's API is a stubbed fetch; the
 * account lookup, rate limit and customer check are mocked. No database needed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CUSTOMER = "cus_Q1hv6y1jedq4p1";
const SUB = "sub_01hv8x29kz0t586xy6zn1a62ny";
const OTHER_SUB = "sub_01hv8x29kz0t586xy6zn1a62nz";
const CANCEL = "https://billing.stripe.com/p/session/test_cancel01";

const mocks = vi.hoisted(() => ({
  account: null as null | { paddle_subscription_id: string | null; id?: number; billing_status?: string },
  lookupFails: false,
  limit: "ok" as "ok" | "limited" | "error",
  customer: "cus_Q1hv6y1jedq4p1" as string | null,
  redirectedTo: null as string | null,
  stored: [] as unknown[][],
  storeFails: false,
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { mocks.redirectedTo = url; throw new Error("NEXT_REDIRECT"); },
}));
vi.mock("@/lib/account", () => ({
  findByManageToken: async () => { if (mocks.lookupFails) throw new Error("db down"); return mocks.account; },
}));
// The only query cancelPlanAction makes itself: the insert of the chosen reason.
vi.mock("@/lib/db", () => ({
  sql: async (_strings: TemplateStringsArray, ...values: unknown[]) => { if (mocks.storeFails) throw new Error("db down"); mocks.stored.push(values); return []; },
}));
vi.mock("@/lib/billing/subscriptions", () => ({ verifiedCustomerFor: async () => mocks.customer }));
vi.mock("@/lib/rate-limit", () => ({ clientIp: () => "203.0.113.9", safeRateLimit: async () => mocks.limit }));

type Call = { url: string; method: string; body: unknown };

describe("cancel deep link", () => {
  const calls: Call[] = [];
  let reply: () => Response;

  beforeEach(() => {
    calls.length = 0;
    process.env.STRIPE_SECRET_KEY = "rk_test_0123456789";
    mocks.account = { paddle_subscription_id: SUB };
    mocks.lookupFails = false;
    mocks.limit = "ok";
    mocks.customer = CUSTOMER;
    mocks.redirectedTo = null;
    mocks.stored = [];
    mocks.storeFails = false;
    reply = () => Response.json({ id: "bps_01", object: "billing_portal.session", url: CANCEL });
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : null });
      return reply();
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.STRIPE_SECRET_KEY;
  });

  describe("createCancelSession", () => {
    const RETURN = "http://localhost:3000/account";
    it("asks for a portal session that opens on cancelling this one subscription and returns its link", async () => {
      const { createCancelSession } = await import("@/lib/billing/stripe");
      expect(await createCancelSession(CUSTOMER, SUB, RETURN)).toBe(CANCEL);
      expect(calls).toEqual([{
        url: "https://api.stripe.com/v1/billing_portal/sessions", method: "POST",
        body: {
          customer: CUSTOMER, return_url: RETURN,
          "flow_data[type]": "subscription_cancel", "flow_data[subscription_cancel][subscription]": SUB,
          "flow_data[after_completion][type]": "redirect", "flow_data[after_completion][redirect][return_url]": RETURN,
        },
      }]);
    });

    it("throws when Stripe returns no link", async () => {
      const { createCancelSession } = await import("@/lib/billing/stripe");
      reply = () => Response.json({ id: "bps_01" });
      await expect(createCancelSession(CUSTOMER, SUB, RETURN)).rejects.toThrow("Stripe returned no portal link");
    });

    it("checks both ids before calling Stripe", async () => {
      const { createCancelSession } = await import("@/lib/billing/stripe");
      await expect(createCancelSession("cus_x", SUB, RETURN)).rejects.toThrow("Invalid Stripe customer id");
      await expect(createCancelSession(`${CUSTOMER}/../x`, SUB, RETURN)).rejects.toThrow("Invalid Stripe customer id");
      await expect(createCancelSession(CUSTOMER, "sub_bad/../x", RETURN)).rejects.toThrow("Invalid Stripe subscription id");
      await expect(createCancelSession(CUSTOMER, "price_01hv8x29kz0t586xy6zn1a62ny", RETURN)).rejects.toThrow("Invalid Stripe subscription id");
      expect(calls).toEqual([]);
    });

    it("an error from Stripe carries the status and code only", async () => {
      const { createCancelSession } = await import("@/lib/billing/stripe");
      reply = () => Response.json({ error: { code: "secret_key_required", type: "invalid_request_error", message: "rk_test_0123456789 lacks…" } }, { status: 403 });
      await expect(createCancelSession(CUSTOMER, SUB, RETURN)).rejects.toThrow(/^Stripe API returned HTTP 403 \(secret_key_required\)$/);
    });
  });

  describe("cancelPlanAction", () => {
    const form = (t = "a".repeat(64)) => { const f = new FormData(); f.set("t", t); return f; };
    const run = async (f = form()) => {
      const { cancelPlanAction } = await import("@/app/cancel-actions");
      try {
        return await cancelPlanAction({ status: "idle" } as never, f);
      } catch (e) {
        if ((e as Error).message === "NEXT_REDIRECT") return "redirected";
        throw e;
      }
    };

    it("opens Stripe's cancel page for the subscription", async () => {
      expect(await run()).toBe("redirected");
      expect(mocks.redirectedTo).toBe(CANCEL);
      expect(calls).toHaveLength(1);
    });

    it("keeps the chosen reason without the address, and only a reason from the list", async () => {
      mocks.account = { paddle_subscription_id: SUB, id: 7, billing_status: "trialing" };
      const f = form();
      f.set("reason", "price");
      expect(await run(f)).toBe("redirected");
      expect(mocks.stored).toEqual([["It costs too much", "Free trial"]]);
      mocks.account = { paddle_subscription_id: SUB, id: 7, billing_status: "active" };
      f.set("reason", "found");
      await run(f);
      expect(mocks.stored[1]).toEqual(["I found a job", "Paid plan"]);
      // No choice, or something typed into the request by hand: nothing is stored.
      mocks.stored = [];
      await run(form());
      f.set("reason", "<script>alert(1)</script>");
      await run(f);
      expect(mocks.stored).toEqual([]);
    });

    it("still opens Stripe when the reason can't be stored, and stores nothing when Stripe couldn't be opened", async () => {
      const f = form();
      f.set("reason", "few");
      mocks.storeFails = true;
      expect(await run(f)).toBe("redirected");
      mocks.storeFails = false;
      reply = () => Response.json({ error: { code: "internal_error" } }, { status: 500 });
      expect(await run(f)).toMatchObject({ status: "error" });
      expect(mocks.stored).toEqual([]);
    });

    it("comes back to the account page after cancelling", async () => {
      expect(await run()).toBe("redirected");
      expect((calls[0].body as Record<string, string>)["flow_data[after_completion][redirect][return_url]"]).toMatch(/\/account$/);
    });

    it("stops before Stripe: invalid link, no plan, no API key, rate limit, unverified customer", async () => {
      mocks.account = null;
      expect(await run()).toEqual({ status: "error", message: "This account link isn't valid any more. Ask for a new one below." });
      mocks.account = { paddle_subscription_id: null };
      expect(await run()).toEqual({ status: "error", message: "There's no plan to cancel for this address." });
      mocks.account = { paddle_subscription_id: SUB };
      delete process.env.STRIPE_SECRET_KEY;
      expect(await run()).toMatchObject({ status: "error", message: expect.stringContaining("Billing management isn't available") });
      process.env.STRIPE_SECRET_KEY = "rk_test_0123456789";
      mocks.limit = "limited";
      expect(await run()).toEqual({ status: "error", message: "Too many attempts. Please try again later." });
      mocks.limit = "error";
      expect(await run()).toMatchObject({ status: "error", message: expect.stringContaining("try again in a minute") });
      mocks.limit = "ok";
      mocks.customer = null;
      expect(await run()).toMatchObject({ status: "error", message: expect.stringContaining("We couldn't open billing for this address") });
      mocks.lookupFails = true;
      expect(await run()).toEqual({ status: "error", message: "Something went wrong on our side. Please try again in a minute." });
      expect(calls).toEqual([]);
      expect(mocks.redirectedTo).toBeNull();
    });

    it("a failed Stripe call asks to try again and redirects nowhere", async () => {
      reply = () => Response.json({ error: { code: "internal_error" } }, { status: 500 });
      expect(await run()).toEqual({ status: "error", message: "We couldn't open billing just now. Please try again in a minute." });
      expect(mocks.redirectedTo).toBeNull();
    });
  });
});
