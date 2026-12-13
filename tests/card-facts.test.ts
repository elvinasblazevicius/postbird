/**
 * A job card's quiet line of facts (cardFacts in src/components/job-card.tsx): everything that is not a
 * pill (place, grade with contract) or the closing date, in words and in a fixed order, nothing dropped.
 * Also the rules that keep the design to one gold and one wording (read from the source files).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cardFacts } from "@/components/job-card";
import { feedbackShown } from "@/components/feedback-button";
import { KEYWORD_HINT } from "@/components/keyword-field";

const now = Date.parse("2026-12-13T12:00:00Z");
const hoursAgo = (h: number) => new Date(now - h * 3_600_000);
const base = {
  title: "Finance and Budget Assistant",
  grade: null as string | null,
  languages: null as string[] | null,
  min_experience_years: null as number | null,
  min_education: null as string | null,
  published_at: hoursAgo(100) as Date | null,
  first_seen_at: hoursAgo(100),
  deadline: null as string | null,
  org_type: "UN system" as string | null,
  country_code: null as string | null,
  city: null as string | null,
  local_only: null as boolean | null,
  job_type: null as string | null,
};
const texts = (job: Partial<typeof base>, opts: Parameters<typeof cardFacts>[1] = {}) => cardFacts({ ...base, ...job }, { now, ...opts }).map((f) => f.text);

describe("a card's line of facts", () => {
  it("lists pay, who may apply, languages, experience, education and the posting date, in that order", () => {
    const facts = cardFacts(
      { ...base, grade: "P-4", country_code: "CH", city: "Geneva", languages: ["French", "Arabic", "Russian"], min_experience_years: 7, min_education: "Master's" },
      { now },
    );
    expect(facts.map((f) => f.key)).toEqual(["pay", "who", "languages", "experience", "education", "posted"]);
    expect(facts[0].text).toMatch(/^Est\. US\$ [\d,]+\/month net$/);
    // The pay estimate keeps its tooltip (how it was worked out).
    expect(facts[0].title).toBeTruthy();
    expect(facts.slice(1).map((f) => f.text)).toEqual(["International post", "Languages: French, Arabic", "7+ years experience", "Master's degree", "Posted 4d ago"]);
    expect(facts[2].title).toBe("The posting asks for French and Arabic");
  });

  it("says who may apply for local posts, with long country names shortened", () => {
    expect(texts({ grade: "NO-B", country_code: "TZ" }, { countryName: "United Republic of Tanzania" })).toContain("Nationals of Tanzania only");
    expect(texts({ grade: "G-5", country_code: "KE" }, { countryName: "Kenya" })).toContain("Local post · Kenya");
    // No grade, no local mark: nothing is said about who may apply.
    expect(cardFacts({ ...base }, { now }).some((f) => f.key === "who")).toBe(false);
  });

  it("names one language in the singular and a posting in another language", () => {
    expect(texts({ languages: ["Arabic"] })).toContain("Language: Arabic");
    expect(texts({ title: "Médecin référent (H/F)" })).toContain("Ad in French");
    // Not twice when the posting's language is also the one it asks for.
    expect(texts({ title: "Médecin référent (H/F)", languages: ["French"] }).filter((t) => /French/.test(t))).toEqual(["Language: French"]);
  });

  it("counts identical posts and leaves out the date when the New pill already says it", () => {
    expect(texts({}, { posts: 3 })).toEqual(["3 posts", "Posted 4d ago"]);
    const fresh = { published_at: hoursAgo(5), first_seen_at: hoursAgo(5) };
    expect(texts(fresh, { isNew: true })).toEqual([]);
    // Sorted newest first there is no New pill, so the line says "Posted today".
    expect(texts(fresh, { isNew: false })).toEqual(["Posted today"]);
    // Older than 30 days: no date at all.
    expect(texts({ published_at: hoursAgo(24 * 40), first_seen_at: hoursAgo(24 * 40) })).toEqual([]);
  });

  it("gives no pay estimate outside the UN scales", () => {
    expect(cardFacts({ ...base, org_type: "NGO", grade: "P-4", country_code: "CH", city: "Geneva" }, { now }).some((f) => f.key === "pay")).toBe(false);
  });
});

describe("feedback button on phones", () => {
  const page = { viewport: 800, pageHeight: 5000 };
  it("stays out of the way at the top and while scrolling down, and comes back on scrolling up", () => {
    expect(feedbackShown({ ...page, y: 0, lastY: 0 })).toBe(false);
    expect(feedbackShown({ ...page, y: 900, lastY: 600 })).toBe(false);
    expect(feedbackShown({ ...page, y: 600, lastY: 900 })).toBe(true);
  });
  it("shows at the end of the page, and on a page shorter than the screen", () => {
    expect(feedbackShown({ ...page, y: 4150, lastY: 4000 })).toBe(true);
    expect(feedbackShown({ viewport: 800, pageHeight: 700, y: 0, lastY: 0 })).toBe(true);
  });
});

describe("one gold, one wording (from the source)", () => {
  const root = path.join(__dirname, "..", "src");
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? (p.includes(`${path.sep}admin`) ? [] : files(p)) : /\.(tsx|css)$/.test(n) ? [p] : [];
  });
  const sources = files(root).map((p) => ({ p: path.relative(root, p), text: readFileSync(p, "utf8") }));

  it("uses the gold token, never the old yellow or a second gold", () => {
    const css = readFileSync(path.join(root, "app", "globals.css"), "utf8");
    expect(css).toMatch(/--highlight:\s*#e8a825/i);
    expect(css).toMatch(/--gold:\s*var\(--highlight\)/);
    // The same gold as the logo's flag and the colour set on <html> from site.config.ts.
    expect(readFileSync(path.join(root, "..", "scripts", "build-logo.py"), "utf8")).toMatch(/GOLD="#E8A825"/);
    expect(readFileSync(path.join(root, "..", "site.config.ts"), "utf8")).toMatch(/highlight:\s*"#E8A825"/);
    const stray = sources.filter(({ p, text }) => p !== path.join("app", "globals.css") && /#ffd23f|#c9973a|#f6d77b|#ffe680|#c9a44c|bg-highlight|text-highlight|border-highlight/i.test(text)).map(({ p }) => p);
    expect(stray).toEqual([]);
  });

  it("keeps the header's alerts button blue and a card's Apply outlined (gold is for Premium)", () => {
    const header = sources.find(({ p }) => p === path.join("components", "site-header.tsx"))!.text;
    expect(header).toMatch(/<AlertsButton className="btn btn-sm btn-primary/);
    expect(header).not.toMatch(/btn-gold/);
    const card = sources.find(({ p }) => p === path.join("components", "job-card.tsx"))!.text;
    expect(card).toMatch(/source="card"\s+className="btn btn-sm btn-outline/);
  });

  it("says the same thing about commas and remote work on the home page and the jobs page", () => {
    expect(KEYWORD_HINT).toBe("Separate keywords with commas.");
    const forms = sources.find(({ p }) => p === path.join("components", "search-forms.tsx"))!.text;
    expect(forms).not.toMatch(/Remote \/ home-based only|Use commas/);
    expect(forms.match(/Remote only/g)?.length).toBeGreaterThanOrEqual(2);
    const browser = sources.find(({ p }) => p === path.join("components", "jobs-browser.tsx"))!.text;
    expect(browser).not.toMatch(/Keywords \(use commas\)/);
    // The keyword box (a box of its own on phones) has a real label.
    expect(browser).toMatch(/id=\{`\$\{formId\}-q`\}[\s\S]{0,400}label="What"/);
  });
});
