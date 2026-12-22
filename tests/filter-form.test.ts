import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The form's client parts read the router; nothing here navigates.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/jobs" }));

const { FilterForm, HIDE_OPTIONS } = await import("@/components/search-forms");

const facets = { orgs: [], countries: [], regions: [], categories: [], grades: [] };
const render = (props: Partial<Parameters<typeof FilterForm>[0]> = {}) =>
  renderToStaticMarkup(createElement(FilterForm, { filters: {}, facets, ...props }));
const read = (p: string) => readFileSync(path.join(__dirname, "..", p), "utf8");

describe("the filter form", () => {
  it("offers every Hide option by default", () => {
    const html = render();
    for (const o of HIDE_OPTIONS) expect(html).toContain(`name="${o.name}"`);
    expect(html).toContain("Hide types of vacancy");
  });

  it("leaves out the Hide options named in `omit`, and keeps the others", () => {
    const html = render({ omit: ["hideintern"] });
    expect(html).not.toContain('name="hideintern"');
    expect(html).not.toContain("Hide internships and traineeships");
    for (const name of ["hidelocal", "hideconsult", "hidevol", "hidesecond"]) expect(html).toContain(`name="${name}"`);
    // A ticked option that is left out is not sent either.
    expect(render({ omit: ["hidevol"], filters: { hidevol: true } })).not.toContain('name="hidevol"');
  });

  it("drops the whole Hide box when every option is left out", () => {
    const html = render({ omit: HIDE_OPTIONS.map((o) => o.name) });
    expect(html).not.toContain("Hide types of vacancy");
  });

  it("serves both layouts from one form with submitOnChange=\"wide\"", () => {
    const html = render({ submitOnChange: "wide", keyword: false, filters: { q: "officer", remote: true } });
    // The phones' sticky button bar, only below the lg breakpoint.
    expect(html).toContain("max-lg:sticky");
    // Phones: Clear keeps the keywords (their own box). Wide screens: one "Clear filters" at the column's top empties everything.
    expect(html).toMatch(/class="[^"]* lg:hidden" href="\/jobs\?q=officer">Clear filters</);
    expect(html.match(/Clear/g)).toHaveLength(1);
    const browser = read("src/components/jobs-browser.tsx");
    expect(browser.indexOf(">Clear filters</Link>")).toBeLessThan(browser.indexOf("<KeywordBox key="));
    // No row of filters above the results on wide screens.
    expect(browser).not.toContain(">Filters:</li>");
  });

  it("is drawn once on the jobs pages, not once per screen size", () => {
    const browser = read("src/components/jobs-browser.tsx");
    expect(browser.match(/<FilterForm\b/g)).toHaveLength(1);
    expect(browser.match(/<KeywordField\b/g)).toHaveLength(1);
    expect(browser).toContain('submitOnChange="wide"');
    // The phone panel opens by CSS (a sibling of the disclosure), so the layout never waits for JavaScript.
    expect(read("src/app/globals.css")).toContain("[data-mobile-filters]:not([open]) + [data-filter-panel] { display: none; }");
  });
});

describe("leave out places", () => {
  const withPlaces = { ...facets, countries: [{ slug: "kenya", name: "Kenya", count: 3 }], regions: [{ slug: "africa", name: "Africa", count: 5 }] };
  it("sits beside Leave out organizations, without counts, and every filter is in view (no More filters fold)", () => {
    const html = renderToStaticMarkup(createElement(FilterForm, { filters: { xwhere: ["kenya"] }, facets: withPlaces }));
    expect(html).toContain("Leave out places");
    expect(html).toContain('name="xwhere"');
    expect(html.indexOf("Leave out organizations")).toBeLessThan(html.indexOf("Leave out places"));
    expect(html).not.toContain('data-fold="more"');
    expect(html).not.toContain("More filters");
    // Organization right after the place, before Hide, Category and Grade.
    expect(html.indexOf(">Organization<")).toBeGreaterThan(-1);
    expect(html.indexOf(">Organization<")).toBeLessThan(html.indexOf("Hide types of vacancy"));
    expect(html).not.toMatch(/name="xwhere"[^]*?Kenya \(3\)/);
  });
  it("isn't offered on a country's own page", () => {
    expect(renderToStaticMarkup(createElement(FilterForm, { filters: {}, facets: withPlaces, hidden: { country: "kenya" } }))).not.toContain("Leave out places");
  });
});
