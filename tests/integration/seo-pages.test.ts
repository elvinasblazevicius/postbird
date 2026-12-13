/**
 * Vacancy pages and landing pages for search engines, against a THROWAWAY database
 * (TEST_DATABASE_URL; tables are emptied). Skipped without one, like the other integration tests.
 *
 * Covers: an older copy of a vacancy posted twice (canonical to the newest copy, no job markup, not
 * in the sitemap), held vacancies (not indexable), the closed-vacancy page, city and kind-of-post
 * pages with the minimum-vacancies threshold, and the numbers on the sources page.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LISTING_SETTINGS } from "@/config/import";
import { cityPageBySlug } from "@/lib/city-pages";

const TEST_DB = process.env.TEST_DATABASE_URL;

const sentence = "The officer leads the planning, delivery and monitoring of the country health programme with national partners. ";
const FULL = `<p>${sentence.repeat(14)}</p>`;

describe.skipIf(!TEST_DB)("vacancy and landing pages for search engines (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let jobs: typeof import("@/lib/jobs");
  let landing: typeof import("@/lib/landing");
  let jobPage: typeof import("@/lib/job-page");
  let page: typeof import("@/app/jobs/[slug]/page");
  let closed: typeof import("@/app/jobs/[slug]/closed-page");
  const id: Record<string, number> = {};
  const slugOf = (key: string) => `${key}-${id[key]}`;
  const params = (key: string) => ({ params: Promise.resolve({ slug: slugOf(key) }) });
  const future = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  const past = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate jobs, job_sources, organizations, sync_runs restart identity cascade");
    jobs = await import("@/lib/jobs");
    landing = await import("@/lib/landing");
    jobPage = await import("@/lib/job-page");
    page = await import("@/app/jobs/[slug]/page");
    closed = await import("@/app/jobs/[slug]/closed-page");

    const [unicef] = await sql`insert into organizations (slug, name, short_name, org_type) values ('unicef', 'UNICEF', 'UNICEF', 'UN system') returning id`;
    const [who] = await sql`insert into organizations (slug, name, short_name, org_type) values ('who', 'World Health Organization', 'WHO', 'UN system') returning id`;
    type Row = { key: string; title: string; org: number; cc: string | null; city: string | null; loc: string | null; cat?: string; type?: string | null; deadline?: string | null; status?: string; held?: boolean; demo?: boolean; daysAgo?: number; full?: boolean; bare?: boolean };
    const rows: Row[] = [
      // One vacancy posted three times: an older copy, the newest listed copy, and a still newer one that is held.
      { key: "older", title: "Health Officer", org: unicef.id, cc: "KE", city: "Nairobi", loc: "Nairobi, Kenya", daysAgo: 5, full: true },
      { key: "newest", title: "Health Officer", org: unicef.id, cc: "KE", city: "Nairobi", loc: "Nairobi, Kenya", daysAgo: 1, full: true },
      { key: "held", title: "Health Officer", org: unicef.id, cc: "KE", city: "Nairobi", loc: "Nairobi, Kenya", daysAgo: 0, held: true, full: true },
      // Closed: one past its closing date, one taken down by its source without a date.
      { key: "expired", title: "Nurse", org: unicef.id, cc: "KE", city: "Nairobi", loc: "Nairobi, Kenya", deadline: past, full: true },
      { key: "gone", title: "Midwife", org: unicef.id, cc: "KE", city: "Nairobi", loc: "Nairobi, Kenya", deadline: null, status: "expired", full: true },
      // More open health vacancies in Nairobi (so six in all with the listed copy), one of them demo data.
      ...[1, 2, 3, 4, 5].map((n): Row => ({ key: `nbo${n}`, title: `Health Specialist ${n}`, org: who.id, cc: "KE", city: n % 2 ? "Nairobi" : null, loc: "Nairobi, Kenya", daysAgo: n + 1 })),
      { key: "demo", title: "Demo Analyst", org: who.id, cc: "KE", city: "Nairobi", loc: "Nairobi, Kenya", demo: true },
      // Geneva, written the French way: two vacancies, below the threshold for an indexed page.
      { key: "gva1", title: "Legal Officer", org: who.id, cc: "CH", city: "Genève", loc: "Genève, Switzerland", cat: "legal" },
      { key: "gva2", title: "Finance Officer", org: who.id, cc: "CH", city: "Geneva", loc: "Geneva", cat: "finance" },
      // "Geneva" in another country is not Geneva, Switzerland.
      { key: "notgva", title: "Field Officer", org: who.id, cc: "US", city: "Geneva", loc: "Geneva, United States", cat: "administration" },
      // Internships in Rome (three: enough for a page), and a single consultancy.
      ...[1, 2, 3].map((n): Row => ({ key: `intern${n}`, title: `Communications Intern ${n}`, org: unicef.id, cc: "IT", city: "Rome", loc: "Rome, Italy", cat: "communications", type: "Internship" })),
      { key: "consult", title: "Evaluation Consultant", org: unicef.id, cc: null, city: null, loc: "Home-based", cat: "monitoring-evaluation", type: "Consultancy" },
      // Kisumu has no checked intro sentence: four vacancies are not enough for an indexed city page.
      ...[1, 2, 3, 4].map((n): Row => ({ key: `kis${n}`, title: `Field Assistant ${n}`, org: who.id, cc: "KE", city: "Kisumu", loc: "Kisumu, Kenya", cat: "administration" })),
      // Posted twice, and the newer copy has no text at all (its page is noindex): the older copy is the one to index.
      { key: "textOlder", title: "Water Engineer", org: who.id, cc: "TH", city: "Bangkok", loc: "Bangkok, Thailand", cat: "wash", daysAgo: 4, full: true },
      { key: "bareNewer", title: "Water Engineer", org: who.id, cc: "TH", city: "Bangkok", loc: "Bangkok, Thailand", cat: "wash", daysAgo: 1, bare: true },
    ];
    for (const [i, r] of rows.entries()) {
      const posted = new Date(Date.now() - (r.daysAgo ?? 2) * 86_400_000);
      const [row] = await sql`
        insert into jobs (slug, title, organization_id, country_code, city, location_text, category, job_type, apply_url, apply_host, url_hash, deadline, status, held, is_demo,
                          published_at, first_seen_at, summary, description_html, content_policy)
        values (${r.key}, ${r.title}, ${r.org}, ${r.cc}, ${r.city}, ${r.loc}, ${r.cat ?? "health"}, ${r.type ?? null}, ${`https://example.org/${i}`}, 'example.org', ${`seo-${i}`},
                ${r.deadline === undefined ? future : r.deadline}, ${r.status ?? "active"}, ${r.held ?? false}, ${r.demo ?? false},
                ${posted}, ${posted}, ${r.bare ? null : "A short summary of the vacancy."}, ${r.full ? FULL : null}, ${r.full ? "full" : r.bare ? "none" : "excerpt"})
        returning id::int as id`;
      id[r.key] = row.id;
    }
    await sql`insert into sync_runs (trigger, status, started_at, finished_at) values ('cron', 'success', now() - interval '3 hours', now() - interval '2 hours'), ('cron', 'failed', now() - interval '1 hour', now() - interval '50 minutes'), ('cron', 'success', now() - interval '10 days', now() - interval '10 days')`;
  });

  afterAll(async () => {
    await sql?.end();
  });

  describe("a vacancy posted twice", () => {
    it("knows the newer copy to index instead of an older copy; a held copy doesn't count", async () => {
      expect(await jobPage.newerIndexableCopy(id.older)).toEqual({ id: id.newest, slug: "newest" });
      expect(await jobPage.newerIndexableCopy(id.newest)).toBeNull();
      expect(await jobPage.newerIndexableCopy(id.nbo1)).toBeNull();
      // The same rule as the lists: exactly the copy the search shows.
      const listed = (await jobs.searchJobs({ org: ["unicef"], country: ["kenya"] }, 50)).items.map((j) => j.id);
      expect(listed).toEqual([id.newest]);
    });

    it("points the older copy's canonical at the newest copy; the newest points to itself", async () => {
      const older = await page.generateMetadata(params("older"));
      expect(older.alternates).toEqual({ canonical: `/jobs/${slugOf("newest")}` });
      expect(older.openGraph?.url).toBe(`/jobs/${slugOf("newest")}`);
      const newest = await page.generateMetadata(params("newest"));
      expect(newest.alternates).toEqual({ canonical: `/jobs/${slugOf("newest")}` });
      expect(newest.robots).toBeUndefined();
    });

    it("gives job markup to the listed copy only", async () => {
      const { jobPostingLd } = await import("@/lib/job-posting");
      const ld = async (key: string) => {
        const job = (await jobs.getJob(id[key]))!;
        return jobPostingLd(job, { url: `https://x.test/jobs/${slugOf(key)}`, open: true, listed: !(await jobPage.newerIndexableCopy(job.id)) });
      };
      expect((await ld("newest"))?.["@type"]).toBe("JobPosting");
      expect(await ld("older")).toBeNull();
      expect(await ld("held")).toBeNull();
      // Listed, but only a summary: no markup either.
      expect(await ld("nbo1")).toBeNull();
    });

    it("lists only the listed copy in the sitemap, and no held, closed or demo vacancy", async () => {
      const ids = (await jobPage.sitemapJobs()).map((j) => j.id);
      expect(ids).toContain(id.newest);
      for (const key of ["older", "held", "expired", "gone", "demo"]) expect(ids).not.toContain(id[key]);
    });

    it("never points a canonical at a newer copy that is itself noindex: the older copy stays the page to index", async () => {
      // The lists show the newer copy (the listed rule), but its page has no text and is kept out of the index.
      expect((await jobs.searchJobs({ category: ["wash"] }, 50)).items.map((j) => j.id)).toEqual([id.bareNewer]);
      expect(await jobPage.newerIndexableCopy(id.textOlder)).toBeNull();
      const older = await page.generateMetadata(params("textOlder"));
      expect(older.alternates).toEqual({ canonical: `/jobs/${slugOf("textOlder")}` });
      expect(older.robots).toBeUndefined();
      // It keeps its job markup and its place in the sitemap; the bare newer copy has neither.
      const { jobPostingLd } = await import("@/lib/job-posting");
      const job = (await jobs.getJob(id.textOlder))!;
      expect(jobPostingLd(job, { url: "https://x.test/j", open: true, listed: !(await jobPage.newerIndexableCopy(job.id)) })?.["@type"]).toBe("JobPosting");
      const ids = (await jobPage.sitemapJobs()).map((j) => j.id);
      expect(ids).toContain(id.textOlder);
      expect(ids).not.toContain(id.bareNewer);
      // On a site that indexes pages without a text, the newer copy is indexable and is the canonical again.
      expect(await jobPage.newerIndexableCopy(id.textOlder, true)).toEqual({ id: id.bareNewer, slug: "bareNewer" });
      const all = (await jobPage.sitemapJobs(45_000, true)).map((j) => j.id);
      expect(all).toContain(id.bareNewer);
      expect(all).not.toContain(id.textOlder);
    });

    it("gives a noindex page no canonical at all", async () => {
      for (const key of ["bareNewer", "held"]) {
        const meta = await page.generateMetadata(params(key));
        expect(meta.robots).toEqual({ index: false, follow: true });
        expect(meta.alternates).toBeUndefined();
      }
    });
  });

  it("a held vacancy's page is not indexable", async () => {
    const held = await page.generateMetadata(params("held"));
    expect(held.robots).toEqual({ index: false, follow: true });
    expect((await jobs.getJob(id.held))!.held).toBe(true);
    expect((await jobs.getJob(id.newest))!.held).toBe(false);
  });

  describe("a closed vacancy", () => {
    it("is noindex, with no canonical", async () => {
      for (const key of ["expired", "gone"]) {
        const meta = await page.generateMetadata(params(key));
        expect(meta.robots).toEqual({ index: false, follow: true });
        expect(meta.alternates).toBeUndefined();
        expect(String(meta.title)).toMatch(/^Closed: /);
      }
    });

    it("gets a page of its own instead of a 404; an unknown vacancy stays a 404", async () => {
      const el = (await page.default(params("expired"))) as React.ReactElement<{ job: { id: number } }>;
      expect(el.type).toBe(closed.ClosedJobPage);
      expect(el.props.job.id).toBe(id.expired);
      const missing = await page.default({ params: Promise.resolve({ slug: "nothing-here-99999999" }) }).catch((e: Error & { digest?: string }) => e);
      expect((missing as { digest?: string }).digest).toContain("404");
      expect((await page.generateMetadata({ params: Promise.resolve({ slug: "nothing-here-99999999" }) })).title).toBe("Vacancy not found");
    });

    it("says when it closed, or that it is no longer open", async () => {
      expect(closed.closedLine({ deadline: "2026-12-03" }, "2026-12-13")).toBe("This vacancy closed on 3 Dec 2026.");
      expect(closed.closedLine({ deadline: null }, "2026-12-13")).toBe("This vacancy is no longer open.");
      // Taken down by its source before its closing date.
      expect(closed.closedLine({ deadline: "2026-12-20" }, "2026-12-13")).toBe("This vacancy is no longer open.");
    });

    it("shows up to five similar vacancies that are open and listed", async () => {
      const job = (await jobs.getJob(id.expired))!;
      const similar = await closed.similarOpenJobs(job);
      expect(similar.length).toBe(closed.CLOSED_PAGE_SIMILAR);
      const ids = similar.map((j) => j.id);
      for (const key of ["expired", "gone", "older", "held"]) expect(ids).not.toContain(id[key]);
      // The same organization's first.
      expect(ids[0]).toBe(id.newest);
    });

    it("never shows demo listings beside a real vacancy", async () => {
      const job = (await jobs.getJob(id.expired))!;
      // The demo listing is in the same category, so it would qualify.
      const everything = (await jobs.similarJobs(job, 50)).map((j) => j.id);
      expect(everything).toContain(id.nbo1);
      expect(everything).not.toContain(id.demo);
      // A closed vacancy with nothing similar is topped up from its country: no demo listing there either.
      const lone = { ...job, category: "legal", org_slug: null };
      expect((await closed.similarOpenJobs(lone)).map((j) => j.id)).not.toContain(id.demo);
      // Beside a demo vacancy (local development) demo listings are fine.
      expect((await jobs.similarJobs({ ...job, is_demo: true }, 50)).map((j) => j.id)).toContain(id.demo);
    });

    it("renders the title, the closed line, similar vacancies and the email sign-up, and no job markup", async () => {
      const job = (await jobs.getJob(id.expired))!;
      const html = renderToStaticMarkup(await closed.ClosedJobPage({ job }));
      expect(html).toContain("<h1");
      expect(html).toContain("Nurse");
      expect(html).toContain("This vacancy closed on");
      expect(html).toContain("Similar open vacancies");
      expect(html).toContain("Health Officer");
      expect(html).toContain("Get vacancies like this by email");
      // The free weekly email's own form, following a search made from the vacancy.
      expect(html).toContain('name="kind" value="alerts"');
      expect(html).toContain('name="source" value="closed-job"');
      expect(html).toMatch(/name="search" value="[^"]*category=health/);
      expect(html).not.toContain("JobPosting");
      expect(html).not.toContain(">Apply<");
    });
  });

  it("chooses a search for \"vacancies like this\" that has enough open vacancies", async () => {
    const job = (await jobs.getJob(id.newest))!;
    // Only one open at UNICEF in Kenya, six in health in Kenya: category and country.
    expect(await jobPage.alertSearchFor(job)).toBe("country=kenya&category=health");
    const intern = (await jobs.getJob(id.intern1))!;
    expect(await jobPage.alertSearchFor(intern)).toBe("category=communications");
  });

  it("words that search from what the page has, exactly as the alert pages describe it (no query for the name)", async () => {
    const { describeSearch } = await import("@/lib/saved-searches");
    const job = (await jobs.getJob(id.newest))!;
    for (const search of ["org=unicef&country=kenya&category=health", "country=kenya&category=health", "category=health", "org=unicef&country=kenya", "org=unicef"]) {
      expect(jobPage.alertSearchLabel(search, job)).toBe(await describeSearch(search));
    }
    expect(jobPage.alertSearchLabel("org=unicef&country=kenya&category=health", job)).toBe("Health jobs, at UNICEF, in Kenya");
    expect(jobPage.alertSearchLabel("", job)).toBeNull();
  });

  describe("city pages", () => {
    const min = LISTING_SETTINGS.minJobsForIndexedLandingPage;

    it("lists the vacancies whose city or location names the city, in its country, counted as listed", async () => {
      const nairobi = cityPageBySlug("nairobi")!;
      const res = await landing.cityJobs(nairobi, 1, 50, false);
      // The listed copy and the five others; not the older or held copy, the closed ones or demo data.
      expect(res.items.map((j) => j.id).sort()).toEqual([id.newest, id.nbo1, id.nbo2, id.nbo3, id.nbo4, id.nbo5].sort());
      expect(res.total).toBe(6);
      expect(await landing.cityCount(nairobi, false)).toBe(6);
      expect((await landing.cityJobs(nairobi, 1, 50, true)).total).toBe(7);
      // Pages: the count stays the whole list's.
      const firstPage = await landing.cityJobs(nairobi, 1, 4, false);
      expect(firstPage.items).toHaveLength(4);
      expect(firstPage.total).toBe(6);
      expect(firstPage.pages).toBe(2);
      expect((await landing.cityJobs(nairobi, 2, 4, false)).items).toHaveLength(2);
    });

    it("matches other spellings, and never the same name in another country", async () => {
      const geneva = cityPageBySlug("geneva")!;
      expect((await landing.cityJobs(geneva, 1, 50, false)).items.map((j) => j.id).sort()).toEqual([id.gva1, id.gva2].sort());
      expect((await landing.cityOrganizations(geneva)).map((o) => [o.slug, o.count])).toEqual([["who", 2]]);
    });

    it("counts every city in one query, the same as each city's own page", async () => {
      const counts = new Map((await landing.cityCounts(false)).map((c) => [c.city.slug, c.count]));
      expect(counts.get("nairobi")).toBe(6);
      expect(counts.get("geneva")).toBe(2);
      expect(counts.get("rome")).toBe(3);
      expect(counts.get("kisumu")).toBe(4);
      expect(counts.has("vienna")).toBe(false);
    });

    it("needs more vacancies for a city without a checked intro; the vacancy page links only to indexable city pages", async () => {
      const { cityIndexMin, CITY_MIN_JOBS_WITHOUT_INTRO } = await import("@/lib/city-pages");
      const kisumu = cityPageBySlug("kisumu")!;
      expect(kisumu.about).toBeUndefined();
      expect(cityIndexMin(kisumu)).toBe(CITY_MIN_JOBS_WITHOUT_INTRO);
      expect(cityIndexMin(cityPageBySlug("rome")!)).toBe(min);
      const locations = await import("@/app/locations/[slug]/page");
      const meta = (slug: string) => locations.generateMetadata({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) });
      // Four vacancies: above the usual threshold, below the one for a city with nothing but numbers to say.
      expect((await meta("kisumu")).robots).toEqual({ index: false, follow: true });
      // Rome has three and a checked sentence: indexed.
      expect((await meta("rome")).robots).toBeUndefined();
      landing.resetIndexableCities();
      const slugs = await landing.indexableCitySlugs();
      expect([...slugs].sort()).toEqual(["nairobi", "rome"]);
    });

    it("keeps a city below the threshold out of the index and the sitemap", async () => {
      const locations = await import("@/app/locations/[slug]/page");
      const meta = (slug: string) => locations.generateMetadata({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) });
      expect(2).toBeLessThan(min);
      expect((await meta("geneva")).robots).toEqual({ index: false, follow: true });
      const nairobi = await meta("nairobi");
      expect(nairobi.robots).toBeUndefined();
      expect(nairobi.alternates).toEqual({ canonical: "/locations/nairobi" });
      expect(nairobi.title).toBe("UN and international organization jobs in Nairobi");
      expect(nairobi.description).toBe("6 open vacancies in Nairobi, Kenya at WHO and UNICEF, with closing dates and links to each employer's own website.");
      // A city with nothing open, and an unknown place.
      expect((await meta("vienna")).robots).toEqual({ index: false, follow: true });
      expect((await meta("atlantis")).title).toBe("Location not found");
      // Countries keep their own pages.
      expect((await meta("kenya")).alternates).toEqual({ canonical: "/locations/kenya" });
    });
  });

  it("the sitemap lists the pages worth indexing, and only those", async () => {
    const { default: sitemap } = await import("@/app/sitemap");
    const urls = (await sitemap()).map((e) => new URL(e.url).pathname);
    expect(urls).toContain(`/jobs/${slugOf("newest")}`);
    for (const key of ["older", "held", "expired", "gone", "demo"]) expect(urls).not.toContain(`/jobs/${slugOf(key)}`);
    expect(urls).toContain("/locations/nairobi");
    expect(urls).toContain("/locations/rome");
    expect(urls).not.toContain("/locations/geneva");
    expect(urls).not.toContain("/locations/kisumu");
    expect(urls).toContain(`/jobs/${slugOf("textOlder")}`);
    expect(urls).not.toContain(`/jobs/${slugOf("bareNewer")}`);
    expect(urls).toContain("/internships");
    expect(urls).not.toContain("/consultancies");
    expect(urls).not.toContain("/volunteer-roles");
    expect(urls).toContain("/sources");
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("kind-of-post pages follow the same threshold", async () => {
    const { jobTypeMetadata } = await import("@/components/job-type-page");
    const none = Promise.resolve({});
    const internships = await jobTypeMetadata("/internships", none);
    expect(internships.robots).toBeUndefined();
    expect(internships.alternates).toEqual({ canonical: "/internships" });
    expect(internships.description).toContain("3 open internships");
    expect((await jobTypeMetadata("/consultancies", none)).robots).toEqual({ index: false, follow: true });
    expect((await jobTypeMetadata("/internships", Promise.resolve({ q: "data" }))).robots).toEqual({ index: false, follow: true });
    // The filter that would empty the page is ignored: the address is the page itself.
    const hidden = await jobTypeMetadata("/internships", Promise.resolve({ hideintern: "1" }));
    expect(hidden.robots).toBeUndefined();
    expect(hidden.alternates).toEqual({ canonical: "/internships" });
  });

  it("the sources page's numbers are counted from the listings and the import history", async () => {
    const c = await landing.coverageNumbers();
    // Listed and not demo: the Health Officer once, five in Nairobi, three in Geneva (two countries), three internships,
    // one consultancy, four in Kisumu and the Water Engineer once.
    expect(c.vacancies).toBe(18);
    expect(c.organizations.map((o) => [o.slug, o.count]).sort()).toEqual([["unicef", 5], ["who", 13]]);
    expect(c.countries).toBe(5);
    // The last import that finished reading the sources: a failed run doesn't count.
    expect(Date.now() - c.lastChecked!.getTime()).toBeGreaterThan(110 * 60_000);
    expect(Date.now() - c.lastChecked!.getTime()).toBeLessThan(130 * 60_000);
    expect(c.checksPastWeek).toBe(1);
  });
});
