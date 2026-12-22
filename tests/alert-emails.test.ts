/**
 * Alert email templates (src/lib/email-templates.ts): the per-email cap on listed
 * vacancies, compact rows and the HTML size. Gmail clips messages over 102 KB of
 * HTML and hides everything after the cut, including the unsubscribe link.
 */
import { describe, expect, it } from "vitest";
import { alertEmail, alertListing, welcomeEmail, capGroups, CV_MATCHES_LISTED, MAX_JOBS_PER_EMAIL, weeklyEmail, withStopLinks, type AlertGroup } from "@/lib/email-templates";
import type { JobListItem } from "@/lib/jobs";
import { absoluteUrl } from "@/lib/site";

const LONG = "Senior Programme Management Officer for Monitoring, Evaluation, Accountability and Learning (MEAL) in Humanitarian Coordination & Resilience Programmes <Regional Hub>, with travel to field locations across the Sahel";

function job(i: number, over: Partial<JobListItem> = {}): JobListItem {
  return {
    id: 1_000_000 + i,
    slug: `senior-programme-management-officer-monitoring-evaluation-accountability-learning-humanitarian-coordination-${i}`,
    title: `${LONG} #${i}`,
    org_name: "United Nations Office for the Coordination of Humanitarian Affairs & Partners",
    org_slug: "ocha",
    org_short: "OCHA",
    org_logo: null,
    country_code: "BF",
    city: "Ouagadougou",
    location_text: null,
    is_remote: false,
    category: "programme-management",
    job_type: "Fixed term",
    grade: "P-4",
    published_at: new Date("2026-11-08T00:00:00Z"),
    first_seen_at: new Date("2026-11-08T00:00:00Z"),
    deadline: "2026-12-01",
    status: "active",
    is_demo: false,
    ...over,
  };
}

const group = (n: number, from: number, total = 500): AlertGroup => ({
  label: `“monitoring evaluation accountability learning humanitarian” at a very long organization name, in West and Central Africa, grade P-4 #${from}`,
  url: `https://postbird.nuevanova.com/jobs?q=monitoring+evaluation+accountability+learning&org=ocha&region=west-and-central-africa&grade=P-4&posted=1&utm_source=alert&utm_medium=email&n=${from}`,
  jobs: Array.from({ length: n }, (_, i) => job(from + i)),
  total,
});

const links = { accountUrl: `https://postbird.nuevanova.com/account?t=${"a".repeat(64)}`, unsubscribeUrl: `https://postbird.nuevanova.com/alerts/unsubscribe?token=${"b".repeat(32)}` };

describe("alert emails", () => {
  it("caps listed vacancies at 50 across searches, shared evenly; every search keeps See all", () => {
    const capped = capGroups([group(20, 0), group(20, 100), group(20, 200), group(20, 300), group(20, 400)]);
    expect(capped.map((g) => g.jobs.length)).toEqual([10, 10, 10, 10, 10]);
    // What a short search doesn't use goes to the others.
    expect(capGroups([group(3, 0), group(20, 100), group(20, 200)], 23).map((g) => g.jobs.length)).toEqual([3, 10, 10]);
    // A vacancy matching several searches is listed once, under the first.
    expect(capGroups([group(4, 0), group(4, 2)]).map((g) => g.jobs.length)).toEqual([4, 2]);
    expect(capped.reduce((n, g) => n + g.jobs.length, 0)).toBe(MAX_JOBS_PER_EMAIL);
    expect(capped.every((g) => g.total === 500)).toBe(true);

    const email = alertEmail({ groups: [group(20, 0), group(20, 100), group(20, 200), group(20, 300), group(20, 400)], frequency: "daily", ...links });
    expect((email.html.match(/\/api\/go\/\d+\?from=alert/g) ?? []).length).toBeGreaterThanOrEqual(MAX_JOBS_PER_EMAIL);
    // Each of the 5 searches keeps its "See all" link.
    expect((email.html.match(/See all 500 new for/g) ?? []).length).toBe(5);
    expect((email.text.match(/See all 500 new for/g) ?? []).length).toBe(5);
    expect(email.subject).toBe("2500 new vacancies match your searches");
  });

  it("never drops a vacancy because an earlier search fetched it without listing it", () => {
    // A broad search first (20 fetched), then a narrow one whose 3 matches are the broad one's last rows.
    const broad = group(20, 0, 100);
    const narrow: AlertGroup = { ...group(0, 0, 3), label: "narrow", jobs: [job(19), job(18), job(17)] };
    const other = group(20, 100);
    const capped = capGroups([broad, narrow, other], 6);
    const ids = (gs: AlertGroup[]) => gs.map((g) => g.jobs.map((j) => j.id - 1_000_000));
    expect(ids(capped)).toEqual([[0, 1], [19, 18], [100, 101]]);
    // Rows the email lists elsewhere are skipped, not repeated.
    expect(ids(capGroups([group(4, 0)], 50, [1_000_001, 1_000_002]))).toEqual([[0, 3]]);
  });

  it("lists a vacancy that matches many searches once, in one section, naming its searches", () => {
    const groups = Array.from({ length: 20 }, (_, k): AlertGroup => ({ ...group(0, 0, 1), label: `search ${k + 1}`, jobs: [job(7)] }));
    const email = alertEmail({ groups, frequency: "daily", ...links });
    expect(email.subject).toBe("1 new vacancy matches your searches");
    expect((email.text.match(/\/api\/go\/\d+/g) ?? []).length).toBe(1);
    expect(email.text).toContain("For search 1, search 2,");
    expect(email.html).toContain("New for your searches");
    expect(email.html).not.toContain("See all 1 new");
  });

  it("a subscriber with 20 full searches still gets one email under 90 KB, every search's See all included", () => {
    const groups = Array.from({ length: 20 }, (_, k) => group(20, k * 100));
    const email = alertEmail({ groups, frequency: "daily", ...links });
    expect(Buffer.byteLength(email.html, "utf8")).toBeLessThan(90 * 1024);
    expect((email.text.match(/\/api\/go\/\d+/g) ?? []).length).toBe(MAX_JOBS_PER_EMAIL);
    expect((email.html.match(/See all 500 new for/g) ?? []).length).toBe(20);
  });

  it("no closing-soon section: each vacancy's closing date is a coloured label on its row", () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const week = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const email = alertEmail({ groups: [{ ...group(2, 0, 2), jobs: [job(1, { deadline: soon }), job(2, { deadline: week })] }], frequency: "daily", ...links });
    expect(email.html).not.toContain("Closing soon");
    expect(email.html).toContain("#fde8e6"); // red: closes tomorrow
    expect(email.html).toContain("#fff1cc"); // amber: within a week
    expect(email.html).toContain("Closes tomorrow");
  });

  it("a maximal paid alert (5 searches × 20 long rows and 10 CV matches) stays under 90 KB, 50 listed, with the unsubscribe link", () => {
    const cv: AlertGroup = { label: "Best fits for your CV", url: "https://x/m", jobs: Array.from({ length: 20 }, (_, i) => ({ ...job(5000 + i), match_score: 85, match_reasons: [{ ok: true, level: "met" as const, text: "Asks for 5 years in M&E: you have about 7, at UNICEF and WFP, in East Africa" }] })), total: 20 };
    const email = alertEmail({ groups: [0, 1, 2, 3, 4].map((k) => group(20, k * 100)), cv, frequency: "daily", ...links });
    expect(Buffer.byteLength(email.html, "utf8")).toBeLessThan(90 * 1024);
    expect(email.html).toContain(links.unsubscribeUrl);
    expect((email.text.match(/\/api\/go\/\d+/g) ?? []).length).toBe(MAX_JOBS_PER_EMAIL);
    const l = alertListing([0, 1, 2, 3, 4].map((k) => group(20, k * 100)), cv);
    expect(l.cv).toHaveLength(CV_MATCHES_LISTED);
    expect(l.search).toHaveLength(MAX_JOBS_PER_EMAIL - CV_MATCHES_LISTED);
    expect(email.subject).toBe("2510 vacancies for your searches and your CV");
  });

  it("shows compact rows: title link, then organization · location · grade · closing date (only what is known)", () => {
    const email = alertEmail({ groups: [{ ...group(1, 0, 1), jobs: [job(1, { title: "Data Officer" }), job(2, { title: "Driver", grade: null, deadline: null, city: null, country_code: null })] }], frequency: "daily", ...links });
    expect(email.text).toContain("Data Officer\nUnited Nations Office for the Coordination of Humanitarian Affairs & Partners · Ouagadougou, Burkina Faso · P-4 · Closes 1 Dec 2026");
    expect(email.text).toContain("Driver\nUnited Nations Office for the Coordination of Humanitarian Affairs & Partners\n");
    // Escaped in HTML.
    expect(email.html).not.toContain("<Regional Hub>");
  });

  it("labels local-only posts in the row as the site's lists do: National Officer posts for nationals only", () => {
    const email = alertEmail({ groups: [{ ...group(3, 0, 3), jobs: [
      job(1, { title: "Programme Analyst", grade: "NO-B" }),
      job(2, { title: "Driver", grade: "G-3" }),
      job(3, { title: "Data Officer" }),
    ] }], frequency: "daily", ...links });
    expect(email.text).toContain("Programme Analyst\nUnited Nations Office for the Coordination of Humanitarian Affairs & Partners · Ouagadougou, Burkina Faso · National Officer B · Nationals only · Closes 1 Dec 2026");
    expect(email.text).toContain("Driver\nUnited Nations Office for the Coordination of Humanitarian Affairs & Partners · Ouagadougou, Burkina Faso · G-3 · Local post · Closes 1 Dec 2026");
    expect(email.text).not.toMatch(/Data Officer\n[^\n]*(Local post|Nationals only)/);
  });

  it("the free weekly email lists what it is given (10 at most from the sender), uses the total in the subject and offers daily alerts once", () => {
    const email = weeklyEmail({ groups: [group(10, 0, 37)], search: "q=data", trialUrl: "https://postbird.nuevanova.com/pricing/trial?search=q%3Ddata", ...links });
    expect(email.subject).toBe("37 new vacancies match your search this week");
    expect((email.text.match(/\/api\/go\/\d+/g) ?? []).length).toBe(10);
    expect(email.text).toContain("See all 37:");
    expect((email.html.match(/Daily alerts and AI matching to your CV are coming/g) ?? []).length).toBe(1);
    expect(email.html).toContain("/pricing/trial?search=q%3Ddata");
    expect(email.html).toContain(links.unsubscribeUrl);
    expect(email.html).toContain(links.accountUrl);
    expect(Buffer.byteLength(email.html, "utf8")).toBeLessThan(90 * 1024);
    const all = weeklyEmail({ groups: [group(1, 0, 1)], search: "", trialUrl: "https://postbird.nuevanova.com/pricing/trial", ...links });
    expect(all.subject).toBe("1 new international vacancy this week");
  });

  it("the free weekly email has a section for each of several saved searches", () => {
    const a = { ...group(3, 0, 3), label: "Data jobs" };
    const b = { ...group(2, 100, 2), label: "Nurse jobs in Kenya" };
    const email = weeklyEmail({ groups: [a, b], search: "q=data", trialUrl: "https://postbird.nuevanova.com/pricing/trial", ...links });
    expect(email.subject).toBe("5 new vacancies match your searches this week");
    expect(email.html).toContain("Data jobs");
    expect(email.html).toContain("Nurse jobs in Kenya");
    expect(email.text).toContain("Nurse jobs in Kenya (2 new)");
    expect((email.text.match(/\/api\/go\/\d+/g) ?? []).length).toBe(5);
  });
});

describe("CV matches in alert emails", () => {
  const fit = {
    ...job(900),
    match_score: 86,
    match_reasons: [
      { ok: true, text: "Your Master's degree meets the Master's degree asked for" },
      { ok: false, text: "Asks for Arabic, which your CV doesn't mention" },
      { ok: true, text: "French is on your CV" },
      { ok: true, text: "A fourth reason" },
    ],
  };
  const both = { ...job(902), match_score: 82, match_reasons: [{ ok: true, level: "met" as const, text: "Asks for WASH experience: you have 6 years" }] };
  const cv: AlertGroup = { label: "Best fits for your CV", url: "https://x/account/matches", jobs: [fit, both], total: 2 };
  const groups: AlertGroup[] = [{ label: "WASH", url: "https://x/jobs", jobs: [job(901), job(902)], total: 2 }];
  const mail = alertEmail({ groups, cv, frequency: "daily", accountUrl: "https://x/a", unsubscribeUrl: "https://x/u" });

  it("comes after the searches' section, with the label and up to three reasons", () => {
    expect(mail.text.indexOf("Best fits for your CV")).toBeGreaterThan(mail.text.indexOf("New for your search"));
    expect(mail.html).toContain("Strong match");
    expect(mail.html).toContain("French is on your CV");
    expect(mail.html).not.toContain("A fourth reason");
    expect(mail.text).toContain("Strong match\n  Fits: Your Master");
    expect(mail.text).toContain("Check: Asks for Arabic");
  });
  it("lists a vacancy in both once: under the search, with its CV match", () => {
    expect((mail.text.match(/\/api\/go\/1000902/g) ?? []).length).toBe(1);
    expect(mail.text.indexOf("Meets: Asks for WASH experience")).toBeLessThan(mail.text.indexOf("Best fits for your CV"));
    expect(mail.text).toContain("Best fits for your CV (1 new match)");
  });
});

describe("stop one search from an email", () => {
  const groups: AlertGroup[] = [
    { label: "WASH", url: "https://x/jobs?q=wash", jobs: [job(910)], total: 1, searchId: 11 },
    { label: "Gender", url: "https://x/jobs?q=gender", jobs: [job(911)], total: 1, searchId: 12 },
  ];

  it("links each search to the unsubscribe page with that search picked", () => {
    const linked = withStopLinks(groups, "tok-0123456789abcdefghij");
    const mail = alertEmail({ groups: linked, frequency: "daily", accountUrl: "https://x/a", unsubscribeUrl: "https://x/u" });
    expect(mail.html).toContain("Stop a search:");
    expect(mail.html).toContain("/alerts/unsubscribe?token=tok-0123456789abcdefghij&amp;search=12");
    expect(mail.text).toContain(`Stop WASH: ${absoluteUrl("/alerts/unsubscribe?token=tok-0123456789abcdefghij&search=11")}`);
  });

  it("offers nothing with a single search (Unsubscribe covers it)", () => {
    expect(withStopLinks(groups.slice(0, 1), "tok-0123456789abcdefghij")[0].stopUrl).toBeUndefined();
  });
  it("with a matched CV but no new fit, says so in one line; not when a fit is listed, nor without a CV", () => {
    const none = alertEmail({ groups: [group(3, 0)], cvMatched: true, frequency: "daily", ...links });
    expect(none.html).toContain("None of the new vacancies checked against your CV so far fits it closely.");
    expect(none.text).toContain("None of the new vacancies checked against your CV so far fits it closely. See all your CV matches:");
    expect(alertEmail({ groups: [group(3, 0)], cvMatched: true, frequency: "weekly", ...links }).text).toContain("checked against your CV so far fits it closely.");
    expect(alertEmail({ groups: [group(3, 0)], frequency: "daily", ...links }).html).not.toContain("fits it closely");
    const fit = { ...job(900), match_score: 88, match_reasons: [] } as Parameters<typeof alertEmail>[0]["groups"][number]["jobs"][number];
    const withFit = alertEmail({ groups: [group(3, 0)], cv: { label: "Best fits for your CV", url: "https://x.test/account/matches", jobs: [fit], total: 1 }, cvMatched: true, frequency: "daily", ...links });
    expect(withFit.html).not.toContain("fits it closely");
    // The fit is also one of the search's vacancies: its match shows under that row, so no line either.
    const inSearch = { ...job(1), match_score: 85, match_reasons: [] } as typeof fit;
    expect(alertEmail({ groups: [group(3, 0)], cv: { label: "Best fits for your CV", url: "https://x.test/account/matches", jobs: [inSearch], total: 1 }, cvMatched: true, frequency: "daily", ...links }).html).not.toContain("fits it closely");
  });
  it("the first emails ask to add the sender to contacts (inbox, not spam); later ones don't", () => {
    const first = weeklyEmail({ groups: [group(2, 0, 2)], search: "", trialUrl: "https://x.test/pricing/trial", first: true, ...links });
    expect(first.text).toMatch(/add \S+@\S+ to your contacts/);
    expect(first.html).toContain("to your contacts");
    expect(weeklyEmail({ groups: [group(2, 0, 2)], search: "", trialUrl: "https://x.test/pricing/trial", ...links }).text).not.toContain("to your contacts");
    const welcome = welcomeEmail({ accountUrl: "https://x.test/account", unsubscribeUrl: "https://x.test/u", trialEndsAt: null, plan: "monthly" });
    expect(welcome.text).toMatch(/add \S+@\S+ to your contacts/);
  });
});
