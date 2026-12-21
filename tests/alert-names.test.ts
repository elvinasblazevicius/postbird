/**
 * Members' own names for their alerts: the name rules (cleanAlertName), what an alert is called
 * (alertTitle), and the name as the alert's heading in the emails, escaped. No database needed.
 */
import { describe, expect, it } from "vitest";
import { ALERT_NAME_MAX, cleanAlertName } from "@/lib/alert-name";
import { alertDescription, alertTitle } from "@/lib/saved-searches";
import { alertEmail, weeklyEmail } from "@/lib/email-templates";
import type { JobListItem } from "@/lib/jobs";

const job = (id: number, title: string): JobListItem => ({
  id, slug: `job-${id}`, title, org_name: "UNICEF", org_slug: "unicef", org_short: null, org_logo: null, country_code: "KE", city: "Nairobi",
  location_text: "Nairobi, Kenya", is_remote: false, category: null, job_type: null, grade: "P-3", published_at: null, first_seen_at: new Date(),
  deadline: null, status: "active", is_demo: false, apply_url: "https://example.org/apply", min_experience_years: null, languages: null,
  org_type: null, local_only: null, min_education: null,
} as unknown as JobListItem);

describe("alert names", () => {
  it("tidies a typed name: trimmed, one space, no control characters; empty is no name; too long is refused", () => {
    expect(cleanAlertName("  Kenya   data\njobs ")).toBe("Kenya data jobs");
    expect(cleanAlertName("   ")).toBeNull();
    expect(cleanAlertName(null)).toBeNull();
    expect(cleanAlertName("x".repeat(ALERT_NAME_MAX))).toBe("x".repeat(ALERT_NAME_MAX));
    expect(cleanAlertName("x".repeat(ALERT_NAME_MAX + 1))).toBe(false);
    // Counted in characters, not UTF-16 units.
    expect(cleanAlertName("🇰🇪".repeat(20))).toBe("🇰🇪".repeat(20));
  });

  it("calls an alert by its name, else by its search in words", () => {
    expect(alertTitle({ search: "q=data", label: "“data”", name: "My data alert" })).toBe("My data alert");
    expect(alertTitle({ search: "q=data", label: "“data”", name: null })).toBe("“data”");
    expect(alertTitle({ search: "", label: null, name: "  " })).toBe("All new vacancies");
    expect(alertDescription({ search: "q=data", label: null })).toBe("Your search");
  });

  it("heads the alert's part of the emails with its name, escaped", () => {
    const groups = [
      { label: alertTitle({ search: "q=data", label: "“data”", name: "<b>Data</b> & stats" }), url: "https://example.org/jobs?q=data", jobs: [job(1, "Data Analyst")], total: 1, searchId: 1 },
      { label: alertTitle({ search: "q=wash", label: "“wash”", name: null }), url: "https://example.org/jobs?q=wash", jobs: [job(2, "WASH Officer")], total: 1, searchId: 2 },
    ];
    const daily = alertEmail({ groups, frequency: "daily", accountUrl: "https://example.org/account", unsubscribeUrl: "https://example.org/u" });
    expect(daily.html).toContain("&lt;b&gt;Data&lt;/b&gt; &amp; stats");
    expect(daily.html).not.toContain("<b>Data</b>");
    expect(daily.text).toContain("<b>Data</b> & stats");
    expect(daily.html).toContain("“wash”");
    const weekly = weeklyEmail({ groups, search: "q=data", accountUrl: "https://example.org/account", unsubscribeUrl: "https://example.org/u", trialUrl: "https://example.org/t" });
    // A section per search, headed by its name.
    expect(weekly.html).toMatch(/<h2[^>]*>&lt;b&gt;Data&lt;\/b&gt; &amp; stats/);
  });
});
