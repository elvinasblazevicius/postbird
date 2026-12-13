/**
 * City and kind-of-post landing pages, the "vacancies like this" search, the closed-vacancy line and
 * the saved list's sign-out handling: the parts that need no database.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DUTY_STATIONS } from "@/config/cities";
import { countryBySlug } from "@/config/countries";
import { LISTING_SETTINGS } from "@/config/import";
import { regionBySlug } from "@/config/regions";
import { CITY_FACTS, CITY_MIN_JOBS_WITHOUT_INTRO, CITY_PAGES, cityIndexMin, cityIntro, cityPageBySlug, cityPageFor, cityPattern } from "@/lib/city-pages";
import { ALERT_MIN_OPEN, chooseAlertSearch, reminderCanCome } from "@/lib/job-page";
import { JOB_TYPE_PAGES, jobTypePage, jobTypePageFor, withoutEmptyingFilter } from "@/lib/job-type-pages";
import { JOB_TYPES } from "@/lib/jobs";
import { importIntervalPhrase, landingMetadata, sourcesStatement } from "@/lib/landing";

/** Job boards and feed readers the site never names. */
const NEVER_NAMED = /reliefweb|impactpool|unjobs|devex|inoreader|linkedin|indeed/i;

const read = (p: string) => readFileSync(path.join(__dirname, "..", p), "utf8");

describe("city pages", () => {
  it("has one page per duty station, other spellings folded into it", () => {
    const geneva = cityPageBySlug("geneva")!;
    expect(geneva).toMatchObject({ name: "Geneva", code: "CH" });
    expect(geneva.names).toEqual(expect.arrayContaining(["Geneva", "Genève", "Geneve", "Genf"]));
    expect(cityPageBySlug("geneve")).toBeUndefined();
    expect(cityPageBySlug("washington-dc")!.names).toEqual(expect.arrayContaining(["Washington, DC", "Washington DC", "Washington"]));
    expect(cityPageBySlug("bogota")!.name).toBe("Bogotá");
    expect(cityPageBySlug("kyiv")!.names).toContain("Kiev");
    for (const name of ["New York", "Nairobi", "Rome", "Vienna", "Bangkok", "Copenhagen"]) expect(CITY_PAGES.some((c) => c.name === name)).toBe(true);
    // Every duty station in the list belongs to a page, or is a country or region that has its own.
    for (const raw of Object.keys(DUTY_STATIONS)) {
      const page = CITY_PAGES.find((c) => c.names.includes(raw));
      if (!page) expect(Boolean(countryBySlug(raw.toLowerCase()) ?? regionBySlug(raw.toLowerCase()))).toBe(true);
    }
  });

  it("never takes the address of a country or region page, and slugs are unique", () => {
    const slugs = CITY_PAGES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) {
      expect(s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(countryBySlug(s)).toBeFalsy();
      expect(regionBySlug(s)).toBeFalsy();
    }
    expect(cityPageBySlug("singapore")).toBeUndefined();
  });

  it("matches a city's names as whole words, with or without accents and apostrophes", () => {
    const matches = (slug: string, text: string) => new RegExp(cityPattern(cityPageBySlug(slug)!).replace(/\\m/g, "\\b").replace(/\\M/g, "\\b")).test(text);
    expect(matches("geneva", "geneve | geneve, switzerland")).toBe(true);
    expect(matches("geneva", "genevax")).toBe(false);
    expect(matches("sana-a", "sanaa")).toBe(true);
    expect(matches("sana-a", "sana'a | yemen")).toBe(true);
    expect(matches("washington-dc", " | washington, dc, united states")).toBe(true);
    expect(matches("rome", "jerome | ")).toBe(false);
    expect(matches("lima", "limassol")).toBe(false);
  });

  it("finds the page for a vacancy's city in its country only", () => {
    expect(cityPageFor("Genève", "CH")?.slug).toBe("geneva");
    expect(cityPageFor("Geneva", "US")).toBeUndefined();
    expect(cityPageFor(null, "CH")).toBeUndefined();
  });

  it("writes the intro from the numbers, with the checked sentence about the city when there is one", () => {
    const geneva = cityPageBySlug("geneva")!;
    const orgs = [{ name: "WHO", count: 40 }, { name: "UNHCR", count: 30 }, { name: "ILO", count: 9 }, { name: "ITU", count: 2 }];
    expect(cityIntro(geneva, { count: 135, orgs })).toBe(
      "135 open vacancies with a duty station in Geneva, Switzerland, at 4 organizations including WHO, UNHCR and ILO. " + geneva.about,
    );
    expect(geneva.about).toContain("headquarters in Geneva");
    // A city without a checked sentence gets the numbers only: nothing is made up.
    const gulu = { slug: "kisumu", name: "Kisumu", code: "KE", names: ["Kisumu"] };
    expect(cityIntro(gulu, { count: 1, orgs: [{ name: "UNICEF", count: 1 }] })).toBe("1 open vacancy with a duty station in Kisumu, Kenya, at UNICEF.");
    expect(cityIntro(gulu, { count: 4, orgs: [{ name: "UNICEF", count: 3 }, { name: "WHO", count: 1 }] })).toBe("4 open vacancies with a duty station in Kisumu, Kenya, at 2 organizations: UNICEF and WHO.");
    expect(cityIntro(gulu, { count: 0, orgs: [] })).toBe("We list no open vacancies in Kisumu, Kenya right now.");
  });

  it("every intro about a city is unique and names no job board", () => {
    const abouts = CITY_PAGES.flatMap((c) => c.about ?? []);
    expect(abouts.length).toBeGreaterThan(20);
    expect(new Set(abouts).size).toBe(abouts.length);
    for (const a of abouts) expect(a).not.toMatch(NEVER_NAMED);
  });

  it("every sentence about a city records where it was checked (the organizations' own websites) and when", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const [city, fact] of Object.entries(CITY_FACTS)) {
      expect(fact.text, city).toMatch(/^[A-Z].*\.$/);
      expect(fact.source.length, city).toBeGreaterThan(0);
      for (const url of fact.source) {
        expect(url, city).toMatch(/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//);
        // Never an encyclopedia, a news site or a job board: the organization's own pages.
        expect(url, city).not.toMatch(/wikipedia|\bnews\b|reliefweb|linkedin|unjobs|devex|impactpool/i);
      }
      expect(fact.checked, city).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(fact.checked <= today, city).toBe(true);
      // Nothing about size or staff numbers, which change as organizations move posts.
      expect(fact.text, city).not.toMatch(/\d|largest|biggest|thousands|hundreds|staff members|employees/i);
      // The sentence belongs to a city page, which shows exactly this text.
      expect(CITY_PAGES.find((c) => c.name === city)?.about, city).toBe(fact.text);
    }
    // And no city page has a sentence from anywhere else.
    for (const c of CITY_PAGES) if (c.about) expect(Object.values(CITY_FACTS).some((f) => f.text === c.about), c.name).toBe(true);
  });

  it("a city without a checked sentence needs more vacancies to be indexed", () => {
    const min = LISTING_SETTINGS.minJobsForIndexedLandingPage;
    expect(cityIndexMin(cityPageBySlug("geneva")!)).toBe(min);
    expect(cityPageBySlug("kisumu")!.about).toBeUndefined();
    expect(cityIndexMin(cityPageBySlug("kisumu")!)).toBe(CITY_MIN_JOBS_WITHOUT_INTRO);
    expect(CITY_MIN_JOBS_WITHOUT_INTRO).toBe(8);
    expect(CITY_MIN_JOBS_WITHOUT_INTRO).toBeGreaterThan(min);
  });

  it("the vacancy page links its duty station to the city page only when that page is indexable", () => {
    const page = read("src/app/jobs/[slug]/page.tsx");
    expect(page).toContain("cityPageFor(job.city, job.country_code)");
    expect(page).toContain("cityPages.has(cityPage.slug)");
  });
});

describe("kind-of-post pages", () => {
  it("covers internships, consultancies, volunteer roles, and traineeships and fellowships, each with real contract types", () => {
    expect(JOB_TYPE_PAGES.map((p) => p.path)).toEqual(["/internships", "/consultancies", "/volunteer-roles", "/traineeships-and-fellowships"]);
    for (const p of JOB_TYPE_PAGES) {
      for (const t of p.types) expect(JOB_TYPES as readonly string[]).toContain(t);
      expect(p.intro.split(/(?<=[.!?])\s/).length).toBeLessThanOrEqual(3);
      // Its route exists and is fixed to the page's own path.
      expect(read(`src/app${p.path}/page.tsx`)).toContain(`const PATH = "${p.path}";`);
    }
    expect(new Set(JOB_TYPE_PAGES.map((p) => p.intro)).size).toBe(JOB_TYPE_PAGES.length);
    // Listed like the category and country pages: rendered from the database on request and cached by the CDN,
    // so nothing in them may read the visitor's cookies or headers.
    for (const f of [...JOB_TYPE_PAGES.map((p) => `src/app${p.path}/page.tsx`), "src/components/job-type-page.tsx"]) {
      expect(read(f)).not.toMatch(/next\/headers|cookies\(|headers\(/);
    }
    expect(read("src/app/internships/page.tsx")).toContain(read("src/app/categories/[slug]/page.tsx").match(/export const dynamic = [^;]+;/)![0]);
    expect(jobTypePageFor("Fellowship")?.path).toBe("/traineeships-and-fellowships");
    expect(jobTypePageFor("Fixed-term")).toBeUndefined();
    expect(jobTypePageFor(null)).toBeUndefined();
  });

  it("records the source and date of every fact in the intros; an intro without sources states none", () => {
    for (const p of JOB_TYPE_PAGES) {
      expect(p.intro, p.path).not.toMatch(NEVER_NAMED);
      for (const url of p.sources) expect(url, p.path).toMatch(/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//);
      if (p.sources.length) expect(p.checked, p.path).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      else expect(p.checked, p.path).toBeUndefined();
    }
    expect(jobTypePage("/volunteer-roles").intro).toContain("UN Volunteers on assignment receive allowances for living costs and apply through UNV's Unified Volunteering Platform.");
    expect(jobTypePage("/volunteer-roles").sources).toEqual(["https://www.unv.org/become-volunteer/volunteer-abroad", "https://www.unv.org/become-volunteer"]);
    // Only the consultancies intro has no sources: it says what the page lists and how to apply, nothing about pay or terms.
    expect(JOB_TYPE_PAGES.filter((p) => !p.sources.length).map((p) => p.path)).toEqual(["/consultancies"]);
    expect(jobTypePage("/consultancies").intro).toBe("Consultancies and individual contracts at UN agencies and other international organizations. Each posting says where the work is done, how long it lasts and how to apply.");
  });

  it("doesn't offer, and ignores, the Hide filter that would leave the page empty", () => {
    const interns = jobTypePage("/internships");
    expect(withoutEmptyingFilter(interns, { hideintern: true, hideconsult: true, q: "data", type: ["Consultancy"] })).toEqual({ hideconsult: true, q: "data" });
    expect(withoutEmptyingFilter(jobTypePage("/consultancies"), { hideconsult: true, hideintern: true })).toEqual({ hideintern: true });
    expect(withoutEmptyingFilter(jobTypePage("/volunteer-roles"), { hidevol: true })).toEqual({});
    // Traineeships are hidden by "Hide internships and traineeships" too.
    expect(withoutEmptyingFilter(jobTypePage("/traineeships-and-fellowships"), { hideintern: true })).toEqual({});
    const listing = read("src/components/job-type-page.tsx");
    for (const name of ["hideintern", "hideconsult", "hidevol"]) expect(listing).toContain(`[&_label:has(input[name=${name}])]:hidden`);
    // The filter panel still names its checkboxes that way.
    const form = read("src/components/search-forms.tsx");
    for (const name of ["hideintern", "hideconsult", "hidevol"]) expect(form).toMatch(new RegExp(`<label[^>]*>\\s*<input type="checkbox" name="${name}"`));
  });

  it("the internships guide links to the internships page, not to a filtered search that isn't indexed", () => {
    const guide = read("src/app/guides/un-internships/page.tsx");
    expect(guide).toContain('{ label: "Open internships", href: "/internships" }');
    expect(guide).not.toContain("/jobs?type=Internship");
  });
});

describe("landing pages and search engines", () => {
  const base = { title: "t", description: "d", path: "/locations/geneva" };
  const min = LISTING_SETTINGS.minJobsForIndexedLandingPage;

  it("keeps a page with too few vacancies out of the index, and indexes it from the threshold", () => {
    expect(landingMetadata({ ...base, count: min - 1, filters: {} }).robots).toEqual({ index: false, follow: true });
    const ok = landingMetadata({ ...base, count: min, filters: {} });
    expect(ok.robots).toBeUndefined();
    expect(ok.alternates).toEqual({ canonical: "/locations/geneva" });
  });

  it("keeps filtered views out of the index without a canonical, and gives later pages their own", () => {
    const filtered = landingMetadata({ ...base, count: 50, filters: { q: "data" } });
    expect(filtered.robots).toEqual({ index: false, follow: true });
    expect(filtered.alternates).toBeUndefined();
    expect(landingMetadata({ ...base, count: 50, filters: { page: 2 } }).alternates).toEqual({ canonical: "/locations/geneva?page=2" });
  });

  it("the trial page, which is noindex, has no canonical to contradict it", () => {
    const trial = read("src/app/pricing/trial/page.tsx");
    expect(trial).toContain("robots: { index: false, follow: true }");
    expect(trial).not.toMatch(/alternates\s*:/);
  });
});

describe("where the vacancies come from", () => {
  it("/about and /sources say the same thing, and it is what the importer does", () => {
    expect(sourcesStatement("every 2 hours")).toBe("We collect vacancies from public job feeds every 2 hours, then read each employer's own vacancy page for details the feed leaves out.");
    for (const f of ["src/app/about/page.tsx", "src/app/sources/page.tsx"]) {
      const page = read(f);
      expect(page).toContain("sourcesStatement(importIntervalPhrase(");
      expect(page).not.toMatch(/career pages and the job feeds they publish/);
      expect(page).not.toMatch(/public job feeds every \d/);
      expect(page).not.toMatch(NEVER_NAMED);
    }
    // /sources is reachable: /about links to it.
    expect(read("src/app/about/page.tsx")).toContain('href="/sources"');
  });

  it("states how often the sources were read from the import history, never a guess", () => {
    expect(importIntervalPhrase(84)).toBe("every 2 hours");
    expect(importIntervalPhrase(168)).toBe("every hour");
    expect(importIntervalPhrase(150)).toBe("every hour");
    expect(importIntervalPhrase(40)).toBe("every 4 hours");
    expect(importIntervalPhrase(7)).toBe("about once a day");
    expect(importIntervalPhrase(0)).toBe("every few hours");
    expect(importIntervalPhrase(Number.NaN)).toBe("every few hours");
  });
});

describe("the Premium reminder line after saving", () => {
  it("shows only while \"3 days before it closes\" can still happen", () => {
    expect(reminderCanCome(null)).toBe(false); // no closing date
    for (const left of [-1, 0, 1, 2, 3]) expect(reminderCanCome(left)).toBe(false);
    expect(reminderCanCome(4)).toBe(true);
    expect(reminderCanCome(30)).toBe(true);
    expect(read("src/app/jobs/[slug]/page.tsx")).toContain("{reminderCanCome(left) ? <SaveReminderHint jobId={job.id} /> : null}");
  });
});

describe("the vacancy page's Apply card", () => {
  it("is the only sticky part of the side column, right under the header, on any screen height", () => {
    const page = read("src/app/jobs/[slug]/page.tsx");
    expect(page).toContain('<div className="z-10 hidden rounded-xl border border-rule bg-paper p-5 lg:sticky lg:top-24 lg:block">');
    // No rule that pins the column to the bottom of short screens (it pushed Apply under the header), and no scrolling inside it.
    expect(page).not.toMatch(/max-height:|bottom-4|overflow-y-auto/);
    expect(page.match(/lg:sticky/g)).toHaveLength(1);
  });
});

describe("the search behind \"Get vacancies like this by email\"", () => {
  const job = { category: "health", org_slug: "unicef", country_code: "KE" };
  const none = { all: 0, categoryCountry: 0, category: 0, orgCountry: 0, org: 0 };

  it("uses category, organization and country when enough vacancies are open for all three", () => {
    expect(chooseAlertSearch(job, { ...none, all: ALERT_MIN_OPEN, categoryCountry: 20, category: 90 })).toBe("org=unicef&country=kenya&category=health");
  });

  it("widens to category and country, then the category, rather than follow a search that rarely brings anything", () => {
    expect(chooseAlertSearch(job, { ...none, all: ALERT_MIN_OPEN - 1, categoryCountry: ALERT_MIN_OPEN, category: 90 })).toBe("country=kenya&category=health");
    expect(chooseAlertSearch(job, { ...none, all: 1, categoryCountry: 2, category: 3 })).toBe("category=health");
  });

  it("follows the organization for a vacancy in the catch-all category, and copes with missing details", () => {
    expect(chooseAlertSearch({ ...job, category: "other" }, { ...none, orgCountry: ALERT_MIN_OPEN, org: 40 })).toBe("org=unicef&country=kenya");
    expect(chooseAlertSearch({ ...job, category: "other" }, { ...none, orgCountry: 1, org: 40 })).toBe("org=unicef");
    expect(chooseAlertSearch({ category: "other", org_slug: null, country_code: "KE" }, none)).toBe("country=kenya");
    expect(chooseAlertSearch({ category: "other", org_slug: null, country_code: null }, none)).toBe("");
    expect(chooseAlertSearch({ category: "health", org_slug: null, country_code: null }, { ...none, all: 99 })).toBe("category=health");
  });

  it("is always a search the sign-up accepts", () => {
    for (const s of [chooseAlertSearch(job, { ...none, all: 9 }), chooseAlertSearch(job, none)]) expect(s).toMatch(/^[\w%=&+.,~-]*$/);
  });
});

describe("the saved list when the account has signed this browser out", () => {
  const forget = vi.fn(async () => {});
  let cookie = "";
  let removed: string[] = [];

  beforeEach(() => {
    vi.resetModules();
    vi.doMock("@/app/account-session-actions", () => ({ forgetAccountAction: forget }));
    forget.mockClear();
    cookie = "pb_in=1";
    removed = [];
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("document", {
      get cookie() { return cookie; },
      // As a browser does: an assignment with Max-Age=0 removes that cookie.
      set cookie(v: string) { if (/^pb_in=;.*Max-Age=0/.test(v)) cookie = ""; },
      documentElement: { removeAttribute: (n: string) => void removed.push(n) },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("@/app/account-session-actions");
  });

  it("on a 401, clears the signed-in mark and says signed out, not \"couldn't load\"", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "not signed in" }), { status: 401 })));
    const tools = await import("@/components/job-tools");
    expect(tools.signedIn()).toBe(true);
    await tools.loadAccount();
    expect(tools.savedSignedOut()).toBe(true);
    expect(tools.savedFailed()).toBe(false);
    expect(tools.signedIn()).toBe(false);
    expect(removed).toEqual(expect.arrayContaining(["data-signed-in", "data-premium"]));
    // The account cookie the browser can't read is cleared by the server.
    expect(forget).toHaveBeenCalledTimes(1);
  });

  it("never asks again on that page when the mark can't be removed (no endless reloading)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    // A mark the page can't clear (set for a parent domain, say).
    vi.stubGlobal("document", { cookie: "pb_in=1", documentElement: { removeAttribute: () => {} } });
    Object.defineProperty(document, "cookie", { get: () => "pb_in=1", set: () => {} });
    const tools = await import("@/components/job-tools");
    await tools.loadAccount();
    expect(tools.signedIn()).toBe(false);
    expect(tools.savedSignedOut()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("on another error, keeps the sign-in and says the list couldn't be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("oops", { status: 500 })));
    const tools = await import("@/components/job-tools");
    await tools.loadAccount();
    expect(tools.savedFailed()).toBe(true);
    expect(tools.savedSignedOut()).toBe(false);
    expect(tools.signedIn()).toBe(true);
    expect(forget).not.toHaveBeenCalled();
  });

  it("loads the list when signed in", async () => {
    const jobs = [{ id: 7, path: "/jobs/x-7", title: "X", org: null, savedAt: "2026-12-01T00:00:00.000Z" }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ jobs }), { status: 200 })));
    const tools = await import("@/components/job-tools");
    await tools.loadAccount();
    expect(tools.savedFailed()).toBe(false);
    expect(tools.savedSignedOut()).toBe(false);
  });

  it("/saved then offers to sign in again, back to /saved", () => {
    const page = read("src/components/saved-jobs.tsx");
    expect(page).toContain("You&apos;ve been signed out.");
    expect(page).toContain('href="/account/login?next=%2Fsaved"');
    expect(page).toContain("Sign in again");
  });

  it("the save prompt keeps the vacancy for Sign up as for Sign in, takes focus, and \"Not now\" is a full-height tap target", () => {
    const tools = read("src/components/job-tools.tsx");
    expect(tools.match(/onClick=\{\(\) => rememberPending\(job\)\}/g)).toHaveLength(2);
    expect(tools).toContain('aria-modal="true"');
    expect(tools).toContain("heading.current?.focus()");
    expect(tools).toContain("opener.focus()");
    expect(tools).toMatch(/onClick=\{onClose\} className="[^"]*min-h-11[^"]*">Not now/);
    // The sign-up page says what the free account is for, and its link goes to the free sign-up form (not the paid card above it on phones).
    expect(read("src/app/alerts/page.tsx")).toContain("<PendingSaveNote");
    expect(tools).toContain('<a href="#alert-signup"');
    expect(read("src/components/alerts-choice.tsx")).toMatch(/id=\{weeklyForm \? "alert-signup" : undefined\} className=\{`[^`]*scroll-mt-24/);
  });
});
