import { describe, expect, it } from "vitest";
import { systemDescription } from "@/lib/feeds/vacancy-page";
import { markedDescription, shownDescription, vacancyHtml } from "@/lib/vacancy-text";

const long = (s: string) => `${s} ${"The officer coordinates the programme with partners and reports on its results. ".repeat(6)}`;

describe("the employer's text on a vacancy's page", () => {
  it("keeps paragraphs, headings and lists, and closes every tag", () => {
    const html = vacancyHtml(`<div><b>Duties</b><p>${long("Lead")}</p><ul><li><p>Draft <strong>reports</li><li>Train staff</ul><div>• Typed bullet</div>`, "Programme Officer", true)!;
    expect(html).toMatch(/^<h3>Duties<\/h3><p>Lead/);
    expect(html).toContain("<ul><li>Draft <strong>reports</strong></li><li>");
    expect(html).toContain("Typed bullet");
    for (const t of ["p", "ul", "li", "strong", "h3"]) expect([t, html.split(`<${t}>`).length]).toEqual([t, html.split(`</${t}>`).length]);
  });

  it("lets nothing unsafe through", () => {
    const html = vacancyHtml(`<p onclick="x()">${long("Text")}</p><script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">bad</a><p>&lt;script&gt;alert(2)&lt;/script&gt; as text</p><a href="https://a.example/x?a=1&amp;b=2">Annex</a><iframe src="//x"></iframe>`, "Text", true)!;
    expect(html).not.toMatch(/onclick|onerror|javascript:|<script|<img|<iframe/i);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('<a href="https://a.example/x?a=1&amp;b=2" rel="nofollow noopener noreferrer" target="_blank">Annex</a>');
  });

  it("drops a web page's menus, cookie notice, buttons and similar jobs", () => {
    const page = `<ul><li><a href="https://e.org/">Careers</a></li></ul><p>We use cookies to offer you the best possible website experience, and we store your preferences in your browser for a year.</p>
      <p>Apply now</p><h2>About the role</h2><p>${long("The Data Analyst")}</p><p>${long("Second part")}</p><p>a.</p><p>b.</p><p>c.</p><p>d.</p><h3>Similar jobs</h3><p>${long("Driver")}</p><p>Apply Later</p>`;
    const html = vacancyHtml(page, "Data Analyst")!;
    expect(html.startsWith("<h3>About the role</h3>")).toBe(true);
    expect(html).not.toMatch(/cookies|Careers|Apply|Similar|Driver/);
  });

  it("gives nothing for a page that isn't about the vacancy, or has too little text", () => {
    expect(vacancyHtml(`<p>${long("Please sign in to continue to the portal")}</p>`, "Hydrogeologist Turkana")).toBeNull();
    expect(vacancyHtml("<p>See the attached terms of reference.</p>", "Driver", true)).toBeNull();
  });

  it("finds the description a page marks as such", () => {
    expect(markedDescription('<div>menu</div><span class="jobdescription"><span>In <span>here</span></span></span><p>foot</p>')).toBe("<span>In <span>here</span></span>");
    expect(markedDescription("<p>none</p>")).toBeNull();
  });

  it("reads the text recruitment systems give, each part once", () => {
    const oracle = systemDescription("oracle", { items: [{ ExternalDescriptionStr: "<p>What</p>", ExternalResponsibilitiesStr: "<p>Duties</p>", ExternalQualificationsStr: "<p>Duties</p>", InternalDescriptionStr: "<p>Inside</p>", ShortDescriptionStr: "teaser" }] });
    expect(oracle).toBe("<div><p>What</p></div>\n<div><p>Duties</p></div>");
    expect(systemDescription("workday", { jobPostingInfo: { jobDescription: "<p>W</p>" } })).toContain("<p>W</p>");
    expect(systemDescription("oracle", {})).toBeNull();
  });

  it("shows the fuller of the two texts, and knows a teaser", () => {
    const page_html = `<p>${long("Full")}</p>`;
    expect(shownDescription({ description_html: "<p>Deliver sessions.</p>", page_html, summary: null })).toEqual({ html: page_html, full: true });
    expect(shownDescription({ description_html: "<p>Deliver sessions.</p>", page_html: null, summary: null }).full).toBe(false);
    const feed = `<p>${long("Feed").repeat(4)}</p>`;
    expect(shownDescription({ description_html: feed, page_html, summary: null })).toEqual({ html: feed, full: true });
  });
});
