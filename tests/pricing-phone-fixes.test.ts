/**
 * The pricing, trial, phone-layout and navigation fixes (December 2026 audit): the plan carried from
 * /pricing to the trial form, the way back from a vacancy to its list, the type-ahead list's side,
 * and the layout rules that keep narrow screens from cutting text off.
 */
import { planFeatures } from "@/components/premium-card";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { chargeLine, DEFAULT_PLAN, planFromQuery, planOptions, trialHref } from "@/lib/early-access-copy";
import { backTarget, isJobPage, listToRemember, parseListReturn } from "@/lib/list-return";
import { listOpensUpward } from "@/components/multi-combobox";

const src = (...p: string[]) => readFileSync(path.join(__dirname, "..", "src", ...p), "utf8");

describe("the plan chosen on /pricing", () => {
  it("is read from ?plan= and anything else falls back", () => {
    expect(planFromQuery("monthly")).toBe("monthly");
    expect(planFromQuery("quarterly")).toBe("quarterly");
    expect(planFromQuery(["monthly", "quarterly"])).toBe("monthly");
    expect(planFromQuery("yearly")).toBeNull();
    expect(planFromQuery(undefined)).toBeNull();
    expect(DEFAULT_PLAN).toBe("quarterly");
  });

  it("is carried by the trial button and preselected on the trial form", () => {
    expect(trialHref("monthly")).toBe("/pricing/trial?plan=monthly");
    expect(src("components", "plan-pick.tsx")).toContain("trialHref(plan)");
    expect(src("app", "pricing", "page.tsx")).toContain("<PlanTrialLink");
    expect(src("app", "pricing", "trial", "page.tsx")).toContain("planFromQuery(sp.plan)");
    expect(src("components", "token-forms.tsx")).toContain("defaultPlan={plan ?? undefined}");
    expect(src("components", "checkout-form.tsx")).toContain("useState<PlanChoiceValue>(defaultPlan)");
  });

  it("shows what each plan charges and when, with one badge on the 3-month card", () => {
    const [q] = planOptions();
    expect(chargeLine(q.price, true)).toBe(`${q.price} charged when your trial ends`);
    expect(chargeLine(q.price, false)).toBe(`${q.price} charged today`);
    const form = src("components", "checkout-form.tsx");
    expect(form).not.toContain(">Best value<");
    expect(form).toContain("chargeLine(p.price, trial)");
  });
});

describe("the Premium card on narrow screens", () => {
  it("never grows past the card: one column at most as wide as the card, on the same rows as the other plan", () => {
    const card = src("components", "premium-card.tsx");
    expect(card).toMatch(/grid-cols-\[minmax\(0,1fr\)\][^"]*md:row-span-10 md:grid-rows-subgrid/);
    expect(card).toMatch(/grid-cols-\[minmax\(0,1fr\)\][^"]*md:row-span-6 md:grid-rows-subgrid/);
  });

  it("keeps the example email inside a 320px screen", () => {
    expect(src("components", "alert-example.tsx")).toContain('className="mx-auto w-full min-w-0 max-w-[340px]"');
  });

  it("shows phones a short example that scrolls with the page, with a way to see it all", () => {
    expect(src("components", "alert-example.tsx")).toContain("See the full example");
    expect(src("app", "globals.css")).toMatch(/\[data-example-phone\] iframe \{ height: 400px; pointer-events: none; \}/);
  });

  it("starts the pricing heading where every other page's starts", () => {
    expect(src("app", "pricing", "page.tsx")).toContain('className="wrap relative pb-16 pt-7"');
  });
});

describe("pricing wording", () => {
  it("uses US spelling and says a refund ends the plan", () => {
    const page = src("app", "pricing", "page.tsx");
    expect(page).not.toMatch(/cancelled/i);
    expect(page).toContain("A refund also cancels your plan");
    expect(src("app", "help", "page.tsx")).toContain("A refund also cancels your plan");
  });

  it("lists no ads among what Premium includes, in the terms too", () => {
    expect(src("app", "terms", "page.tsx")).toContain("no ads while you&apos;re signed in");
    expect(planFeatures().at(-1)).toMatchObject({ free: null, premium: "Ad-free" });
  });

  it("lists the same features in both plans, a few words each, and shows only real testimonials", () => {
    const rows = planFeatures();
    // premium-card.tsx's cards span a row for each: name, price, these, button, small print.
    expect(rows).toHaveLength(6);
    for (const r of rows) for (const text of [r.free, r.premium]) if (text) expect(text.split(" ").length).toBeLessThanOrEqual(7);
    expect(rows[0]).toMatchObject({ free: "Weekly job alerts", premium: "Daily or weekly job alerts" });
    // The one place both cards come from.
    for (const f of [["components", "alerts-choice.tsx"], ["components", "jobs-browser.tsx"], ["app", "pricing", "page.tsx"]]) expect(src(...f).match(/<PlanCard\b/g)?.length).toBeGreaterThanOrEqual(2);
    expect(src("components", "testimonials.tsx")).toContain("approved_at is not null");
  });
});

describe("back from a vacancy to its list", () => {
  it("remembers the list a vacancy was opened from", () => {
    expect(isJobPage("/jobs/data-analyst-p-3-unicef-12")).toBe(true);
    expect(isJobPage("/jobs")).toBe(false);
    expect(listToRemember({ pathname: "/jobs", search: "?q=data&where=kenya" }, { pathname: "/jobs/data-analyst-12" }))
      .toEqual({ list: "/jobs?q=data&where=kenya", job: "/jobs/data-analyst-12" });
    expect(listToRemember({ pathname: "/organizations/unicef", search: "" }, { pathname: "/jobs/x-1" })?.list).toBe("/organizations/unicef");
    // Not from one vacancy to another (the list stays the one the visitor came from), and not for other links.
    expect(listToRemember({ pathname: "/jobs/a-1", search: "" }, { pathname: "/jobs/b-2" })).toBeNull();
    expect(listToRemember({ pathname: "/jobs", search: "" }, { pathname: "/pricing" })).toBeNull();
  });

  it("goes back with the browser when the visitor came straight from the list, else to it, else to /jobs", () => {
    const stored = { list: "/jobs?q=data", job: "/jobs/a-1" };
    expect(backTarget(stored, "/jobs/a-1")).toEqual({ href: "/jobs?q=data", label: "Jobs", history: true });
    expect(backTarget(stored, "/jobs/b-2")).toEqual({ href: "/jobs?q=data", label: "Jobs", history: false });
    expect(backTarget({ list: "/organizations/unicef", job: "/jobs/a-1" }, "/jobs/a-1").label).toBe("Back");
    expect(backTarget(null, "/jobs/a-1")).toEqual({ href: "/jobs", label: "Jobs", history: false });
  });

  it("only ever leads to this site", () => {
    expect(parseListReturn(JSON.stringify({ list: "//evil.example/jobs", job: "/jobs/a-1" }))).toBeNull();
    expect(parseListReturn(JSON.stringify({ list: "https://evil.example", job: "/jobs/a-1" }))).toBeNull();
    expect(parseListReturn(JSON.stringify({ list: "/\\evil.example", job: "/jobs/a-1" }))).toBeNull();
    expect(parseListReturn("not json")).toBeNull();
    expect(parseListReturn(JSON.stringify({ list: "/jobs?q=x", job: "/jobs/a-1" }))).toEqual({ list: "/jobs?q=x", job: "/jobs/a-1" });
  });

  it("is used by the vacancy page's back link", () => {
    expect(src("app", "jobs", "[slug]", "page.tsx")).toContain("backToList");
    expect(src("app", "layout.tsx")).toContain("<ListMemory />");
  });
});

describe("the site menu", () => {
  it("takes a tap outside it with a backdrop, so what is underneath isn't opened too", () => {
    const nav = src("components", "site-nav.tsx");
    expect(nav).toContain("data-menu-backdrop");
    expect(nav.match(/<MenuBackdrop open=\{open\} close=\{close\} \/>/g)?.length).toBe(2);
  });
});

describe("the place and organization pickers on phones", () => {
  it("open upward only when the room below is too small and there is more above", () => {
    expect(listOpensUpward({ fieldTop: 400, fieldBottom: 444, viewTop: 72, viewBottom: 560 })).toBe(true);
    expect(listOpensUpward({ fieldTop: 100, fieldBottom: 144, viewTop: 72, viewBottom: 560 })).toBe(false);
    expect(listOpensUpward({ fieldTop: 90, fieldBottom: 134, viewTop: 72, viewBottom: 250 })).toBe(false);
  });

  it("line counts up with the names and scroll the field to the top on focus", () => {
    const combo = src("components", "multi-combobox.tsx");
    expect(combo).toContain("flex cursor-pointer items-center justify-between");
    expect(combo).toContain("onFocusSmall()");
  });
});

describe("cards and filters on phones", () => {
  it("wrap a card's two pills instead of cutting one off", () => {
    const card = src("components", "job-card.tsx");
    expect(card).not.toContain("oneLine");
    expect(card).toContain('className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5"');
  });

  it("give tick boxes, '… more' and footer links a 44px tap height on phones", () => {
    const forms = src("components", "search-forms.tsx");
    expect(forms.match(/text-\[0\.95rem\] text-ink max-sm:min-h-11/g)?.length).toBeGreaterThanOrEqual(3);
    // 44px below lg (the filters panel) and 28px above it, from the accessibility fixes.
    expect(forms).toMatch(/text-accent max-lg:min-h-11 max-sm:text-sm \[&::-webkit-details-marker\]:hidden">\s*\{rest\.length\} more/);
    expect(src("components", "site-footer.tsx")).toContain("max-sm:[&_a]:py-3");
    expect(src("app", "about", "page.tsx")).toContain("min-h-11");
  });

  it("start 'Clear filters' on the chips' left edge", () => {
    expect(src("components", "jobs-browser.tsx")).not.toContain('className="px-1 text-sm font-medium text-accent underline underline-offset-2">Clear filters');
  });

  it("keep the home search the same height before and after its script runs", () => {
    expect(src("components", "search-forms.tsx")).toContain("chosen.length > 0 && chosen.length < max ?");
    expect(src("app", "globals.css")).toContain("#hero-search .hero-main legend {");
  });
});
