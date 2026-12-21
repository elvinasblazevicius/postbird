/**
 * Accessibility, content and SEO fixes (December 2026 audit, round 2): the parts that need no database or browser.
 * Keyboard behaviour was checked in headless Chrome; these keep the pieces from coming undone.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanSummary, clip, jobMetaDescription, META_DESCRIPTION_MAX } from "@/lib/job-meta";
import { closesLead, daysBetween, localTodayISO } from "@/lib/deadline-words";
import { closingText } from "@/lib/email-templates";
import { postingProfile, usuallyPosts } from "@/lib/org-profile";
import { unsortedCount } from "@/components/week-in-review";
import { compactCountryName } from "@/components/hero-countries";

const read = (p: string) => readFileSync(path.join(__dirname, "..", p), "utf8");

describe("vacancy meta descriptions", () => {
  const base = { title: "Driver", org: "UNHCR", where: "Nairobi, Kenya", closes: "19 Jan 2027" };

  it("start with what, who, where and until when, then the summary", () => {
    const d = jobMetaDescription({ ...base, summary: "The driver will operate under the overall guidance of the Head of Office." });
    expect(d).toBe("Driver at UNHCR in Nairobi, Kenya. Closes 19 Jan 2027. The driver will operate under the overall guidance of the Head of Office.");
  });

  it("leave out employer boilerplate the summaries open with", () => {
    for (const summary of [
      "General Information Type of contract: Fixed term Grade: F/G Duration: 2 years.",
      "Position Title: Driver Location: Juba Grade: G-3",
      "By clicking the link above you will be redirected to the application page.",
      "Closes 21 Dec 2026. Contract Type: service contract Deadline for Applications December 21, 2026 Hardship Level A",
      "UNOPS will at no stage of the recruitment process request candidates to make payments of any kind.",
      "UNIDO is fully committed to achieving and maintaining workforce gender parity.",
      "Click to view this pdf file in your browser: https://example.org/vacancy.pdf",
      "24653 | Registry Deadline for Applications: 04/01/2027 Organizational Unit: General Services Section",
    ]) {
      expect(cleanSummary(summary), summary).toBe("");
      expect(jobMetaDescription({ ...base, summary }), summary).toBe("Driver at UNHCR in Nairobi, Kenya. Closes 19 Jan 2027. Apply on the employer's website.");
    }
  });

  it("keeps the job's own sentences around the boilerplate", () => {
    expect(cleanSummary("By clicking the link above you apply. Support humanitarian reporting in Nigeria. UNOPS will at no stage of the recruitment process request payments."))
      .toBe("Support humanitarian reporting in Nigeria.");
    expect(cleanSummary("1. Assist in the implementation and monitoring of project activities.")).toBe("Assist in the implementation and monitoring of project activities.");
  });

  it("never runs past what search engines show, and cuts at a word", () => {
    const d = jobMetaDescription({ ...base, summary: "Provide administrative oversight for operations ".repeat(10) });
    expect(d.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
    expect(d.endsWith("…")).toBe(true);
    expect(d).not.toMatch(/\s…$/);
    expect(clip("short")).toBe("short");
  });

  it("says only what is known (no place, no date, no organization)", () => {
    expect(jobMetaDescription({ title: "Intern", org: null, where: null, closes: null, summary: null })).toBe("Intern. Apply on the employer's website.");
  });
});

describe("closing dates in words", () => {
  it("counts days from the visitor's own date", () => {
    // 06:00 on 23 Dec in Bangkok is still 22 Dec in UTC: the local date is what counts for the visitor.
    expect(localTodayISO(new Date(2026, 11, 23, 6, 0))).toBe("2026-12-23");
    expect(daysBetween("2026-12-22", "2026-12-23")).toBe(-1);
    expect(closesLead(daysBetween("2026-12-22", "2026-12-23"), "card")).toBe("Closed");
    expect(closesLead(0, "card")).toBe("Closes today");
    expect(closesLead(1, "page")).toBe("Closes tomorrow");
    expect(closesLead(29, "card")).toBe("Closes in 29 days");
    expect(closesLead(75, "card")).toBe("Closes");
    expect(closesLead(75, "page")).toBe("Closes in 75 days");
  });

  describe("in emails, with the days left and the date as on the site", () => {
    afterEach(() => vi.useRealTimers());
    it("gives both", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-21T09:00:00Z"));
      expect(closingText("2027-01-19")).toBe("Closes in 29 days (Tue 19 Jan 2027)");
      expect(closingText("2026-12-21")).toBe("Closes today (Mon 21 Dec)");
      expect(closingText("2026-12-22")).toBe("Closes tomorrow (Tue 22 Dec)");
      expect(closingText("2027-03-30")).toBe("Closes 30 Mar 2027");
      expect(closingText("2026-12-01")).toBe("Closes 1 Dec 2026");
    });
  });

  it("the cards and the vacancy page say it in the visitor's time zone once loaded", () => {
    expect(read("src/components/job-card.tsx")).toMatch(/<LocalCloses deadline=\{deadline\} initial=\{lead\} variant="card" \/>/);
    expect(read("src/app/jobs/[slug]/page.tsx")).toMatch(/<LocalCloses deadline=\{job\.deadline\} initial=\{closesIn\} variant="page" \/>/);
  });
});

describe("what an employer type usually posts", () => {
  it("measures against all its listings, not only those that state the detail", () => {
    // /un-jobs: 23% consultancies and 13% Professional grades of all listings, most stating neither.
    expect(usuallyPosts({
      total: 100,
      types: [{ k: "Consultancy", n: 23 }, { k: "Fixed-term", n: 20 }, { k: "Internship", n: 5 }],
      grades: [{ k: "P-3", n: 13 }, { k: "G-5", n: 10 }],
    })).toBeNull();
    const line = postingProfile({
      categories: [{ slug: "health", name: "Health", count: 60 }, { slug: "it", name: "IT", count: 40 }],
      types: [{ job_type: "Consultancy", count: 23 }, { job_type: "Fixed-term", count: 20 }],
      grades: [{ grade: "P-3", count: 13 }],
    });
    expect(line).toBe("The largest fields right now are health and IT.");
  });
});

describe("home page numbers", () => {
  it("the employer types add up to the total, with the rest said", () => {
    expect(unsortedCount(3306, [1861, 966, 305, 107, 31])).toBe(36);
    expect(unsortedCount(10, [6, 5])).toBe(0);
    const home = read("src/app/page.tsx");
    expect(home).toContain("unsortedCount(stats.active");
    expect(read("src/components/week-in-review.tsx")).toContain("unsortedCount(week.total");
  });

  it("names a country one way in the hero and the duty-station row, and the row doesn't repeat the hero's eight", () => {
    expect(compactCountryName("cd", "Democratic Republic of the Congo")).toBe("DR Congo");
    expect(compactCountryName("KE", "Kenya")).toBe("Kenya");
    const home = read("src/app/page.tsx");
    expect(home).not.toMatch(/<Flag code=\{c\.code\}[^\n]*\n\s*\{c\.name\}/);
    expect(home).toContain('i < 8 ? "lg:hidden" : "max-lg:hidden"');
  });
});

describe("keyboard and screen readers", () => {
  it("puts the cookie question right after Skip to content, and keeps focused things clear of it and the header", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout.indexOf("<AdsManager")).toBeGreaterThan(layout.indexOf("Skip to content"));
    expect(layout.indexOf("<AdsManager")).toBeLessThan(layout.indexOf("<SiteHeader"));
    const css = read("src/app/globals.css");
    expect(css).toMatch(/scroll-padding-top: 5\.5rem/);
    expect(css).toMatch(/scroll-padding-bottom: calc\(var\(--consent-h, 0px\) \+ var\(--sticky-bottom, 0px\)\)/);
    expect(read("src/components/ads.tsx")).toContain('root.style.setProperty("--consent-h"');
  });

  it("doesn't call the active option of a multi-choice list 'selected'", () => {
    expect(read("src/components/multi-combobox.tsx")).not.toMatch(/aria-selected=/);
  });

  it("offers Skip to results before the filters", () => {
    const browser = read("src/components/jobs-browser.tsx");
    expect(browser.indexOf('href="#results"')).toBeLessThan(browser.indexOf("<KeywordBox"));
    expect(browser).toMatch(/<section id="results" tabIndex=\{-1\}/);
  });

  it("makes More filters a disclosure button once the script runs", () => {
    const toggle = read("src/components/hero-more-toggle.tsx");
    expect(toggle).toMatch(/<button id="hero-more" type="button"[^>]*aria-expanded=\{open\}/);
    expect(read("src/app/globals.css")).toContain('#hero-more[aria-expanded="true"]');
  });

  it("places the Premium card's name under the section heading where it sits inside one", () => {
    expect(read("src/components/alerts-choice.tsx")).toMatch(/<PremiumCard\s+headingLevel=\{3\}/);
    expect(read("src/components/jobs-browser.tsx")).toMatch(/<PremiumCard\s+headingLevel=\{3\}/);
  });

  it("gives the filter lists' folds a tap area of at least 24px (44px on touch-size screens)", () => {
    const forms = read("src/components/search-forms.tsx");
    const summaries = forms.match(/<summary className="[^"]*"/g) ?? [];
    expect(summaries.length).toBeGreaterThan(3);
    for (const s of summaries) expect(s, s).toMatch(/min-h-(7|11)|py-1 text-sm/);
  });
});

describe("content", () => {
  it("has a space before 'again' in the privacy policy's Premium line", () => {
    expect(read("src/app/privacy/page.tsx")).toMatch(/offering you \{siteConfig\.premium\.name\}\{" "\}\s+again/);
  });
  it("links no dead or wrong-language official pages", () => {
    const guides = ["how-to-get-a-un-job", "epso-exams", "un-competency-based-interview", "un-young-professionals-programme", "eu-blue-book-traineeship"].map((g) => read(`src/app/guides/${g}/page.tsx`)).join("\n");
    for (const dead of ["hr.un.org/node/3140", "eu-careers.europa.eu/mt/", "selection.eu-careers.europa.eu/mt/", "hr.un.org/sites/hr.un.org/files", "un-values-and-behaviours-framework-0", "eu-careers.europa.eu/en/node/15983", "competition-model-permanent-officials", "UN_Interview_Preparation_NOREC"]) {
      expect(guides).not.toContain(dead);
    }
  });
  it("warns on every vacancy page that genuine employers never charge fees", () => {
    expect(read("src/app/jobs/[slug]/page.tsx")).toContain("Genuine international organizations don&apos;t charge fees at any stage of");
  });
  it("says on /contact why the address is on nuevanova.com", () => {
    expect(read("src/app/contact/page.tsx")).toContain("the address is on nuevanova.com because {siteConfig.operator.name} runs {siteConfig.name}");
  });
});
