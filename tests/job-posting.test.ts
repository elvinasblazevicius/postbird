/**
 * Google's job markup: the gate (only a real, full description) and the fields of the pages that
 * qualify (src/lib/job-posting.ts). Google does not allow incomplete job descriptions.
 */
import { describe, expect, it } from "vitest";
import { descriptionText, FULL_DESCRIPTION_MIN_CHARS, isFullDescription, jobPostingLd, type JobPostingInput } from "@/lib/job-posting";

const sentence = "The officer leads the planning, delivery and monitoring of the country programme with national partners. ";
const FULL = `<p>${sentence.repeat(8)}</p><ul>${"<li>Coordinate the work of the field offices and report on results every quarter.</li>".repeat(6)}</ul>`;

const job = (over: Partial<JobPostingInput> = {}): JobPostingInput => ({
  title: "Programme Officer",
  org_name: "UNICEF",
  org_short: "UNICEF",
  description_html: FULL,
  content_policy: "full",
  published_at: new Date("2026-12-01T10:00:00Z"),
  first_seen_at: new Date("2026-12-02T08:00:00Z"),
  deadline: "2026-12-31",
  job_type: "Consultancy",
  reference: "REQ-123",
  city: "Nairobi",
  country_code: "KE",
  is_remote: false,
  is_demo: false,
  held: false,
  ...over,
});
const page = { url: "https://example.org/jobs/programme-officer-1", open: true, listed: true };

describe("a full job description", () => {
  it("accepts the employer's full text", () => {
    expect(descriptionText(FULL).length).toBeGreaterThan(FULL_DESCRIPTION_MIN_CHARS);
    expect(isFullDescription(FULL)).toBe(true);
  });

  it("refuses a one-sentence summary and a text cut off after a few lines", () => {
    expect(isFullDescription("<p>Support UNFPA Nigeria's gender equality and human rights programmes through policy engagement and advoca</p>")).toBe(false);
    expect(isFullDescription(`<p>${sentence.repeat(5)}</p>`)).toBe(false); // about 500 characters
    expect(isFullDescription(null)).toBe(false);
    expect(isFullDescription("")).toBe(false);
  });

  it("counts text, not markup or entities", () => {
    const padded = `<div class="${"x".repeat(2000)}"><p>Short text.</p>${"&nbsp;".repeat(400)}</div>`;
    expect(descriptionText(padded)).toBe("Short text.");
    expect(isFullDescription(padded)).toBe(false);
  });

  it("refuses a text with \"undefined\" left by a broken source page, however long", () => {
    expect(isFullDescription(`<p>Staffing Exercise : undefined</p>${FULL}`)).toBe(false);
  });

  it("refuses a list of fields, as lines, as table cells or run together", () => {
    const lines = Array.from({ length: 60 }, (_, i) => `<p>Field number ${i} : Value of the field ${i}</p>`).join("");
    expect(descriptionText(lines).length).toBeGreaterThan(FULL_DESCRIPTION_MIN_CHARS);
    expect(isFullDescription(lines)).toBe(false);
    const table = `<table>${Array.from({ length: 80 }, (_, i) => `<tr><td>Requisition field ${i}</td><td>Value ${i} of it</td></tr>`).join("")}</table>`;
    expect(descriptionText(table).length).toBeGreaterThan(FULL_DESCRIPTION_MIN_CHARS);
    expect(isFullDescription(table)).toBe(false);
    const inline = `<p>${Array.from({ length: 50 }, (_, i) => `Contract Type: continuing Term Duration: Open-Ended Grade: G${i} Location: Washington`).join(" ")}</p>`;
    expect(isFullDescription(inline)).toBe(false);
  });

  it("accepts a full text that starts with a short table of fields", () => {
    const withTable = `<table><tr><td>Requisition ID</td><td>37300</td></tr><tr><td>Office City</td><td>London</td></tr></table>${FULL}`;
    expect(isFullDescription(withTable)).toBe(true);
  });
});

describe("JobPosting markup", () => {
  it("is emitted with Google's required and recommended fields for a listed vacancy with its full text", () => {
    const ld = jobPostingLd(job(), page)!;
    expect(ld["@type"]).toBe("JobPosting");
    expect(ld.title).toBe("Programme Officer");
    expect(ld.description).toBe(FULL);
    expect(ld.datePosted).toBe("2026-12-01T10:00:00.000Z");
    expect(ld.validThrough).toBe("2026-12-31T23:59:59Z");
    expect(ld.hiringOrganization).toEqual({ "@type": "Organization", name: "UNICEF", sameAs: "https://unicef.org" });
    expect(ld.jobLocation).toEqual({ "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Nairobi", addressCountry: "KE" } });
    expect(ld.directApply).toBe(false);
    expect(ld.identifier).toEqual({ "@type": "PropertyValue", name: "UNICEF", value: "REQ-123" });
    expect(ld.employmentType).toBe("CONTRACTOR");
    expect(ld.url).toBe(page.url);
    expect(ld.jobLocationType).toBeUndefined();
    expect(ld.applicantLocationRequirements).toBeUndefined();
  });

  it("is not emitted without a full description", () => {
    expect(jobPostingLd(job({ description_html: "<p>Manage procurement and logistics operations in Papua New Guinea for IOM.</p>" }), page)).toBeNull();
    expect(jobPostingLd(job({ description_html: `<p>Staffing Exercise : undefined</p>${FULL}` }), page)).toBeNull();
    expect(jobPostingLd(job({ description_html: null }), page)).toBeNull();
    // The full text may only be republished from a feed whose content policy allows it.
    expect(jobPostingLd(job({ content_policy: "excerpt" }), page)).toBeNull();
  });

  it("is not emitted for a closed, held or demo vacancy, or an older copy of a vacancy listed again", () => {
    expect(jobPostingLd(job(), { ...page, open: false })).toBeNull();
    expect(jobPostingLd(job(), { ...page, listed: false })).toBeNull();
    expect(jobPostingLd(job({ held: true }), page)).toBeNull();
    expect(jobPostingLd(job({ is_demo: true }), page)).toBeNull();
    expect(jobPostingLd(job({ org_name: null }), page)).toBeNull();
  });

  it("needs a country: Google requires addressCountry, and a country applicants may work from for a remote job", () => {
    expect(jobPostingLd(job({ country_code: null }), page)).toBeNull();
    expect(jobPostingLd(job({ country_code: null, is_remote: true }), page)).toBeNull();
    const noCity = jobPostingLd(job({ city: null }), page)!;
    expect(noCity.jobLocation).toEqual({ "@type": "Place", address: { "@type": "PostalAddress", addressCountry: "KE" } });
  });

  it("marks a remote job as TELECOMMUTE with the country applicants work from, and no place of work", () => {
    const ld = jobPostingLd(job({ is_remote: true }), page)!;
    expect(ld.jobLocationType).toBe("TELECOMMUTE");
    expect(ld.applicantLocationRequirements).toEqual({ "@type": "Country", name: "Kenya" });
    expect(ld.jobLocation).toBeUndefined();
  });

  it("leaves out what isn't known: no closing date, no reference, no matching employment type, no known website", () => {
    const ld = jobPostingLd(job({ deadline: null, reference: null, job_type: "Fixed-term", org_name: "Helpers International", org_short: null, published_at: null }), page)!;
    expect(ld.validThrough).toBeUndefined();
    expect(ld.identifier).toBeUndefined();
    expect(ld.employmentType).toBeUndefined();
    expect(ld.hiringOrganization).toEqual({ "@type": "Organization", name: "Helpers International" });
    // Without a published date, the day we first saw it.
    expect(ld.datePosted).toBe("2026-12-02T08:00:00.000Z");
    expect(jobPostingLd(job({ job_type: "Internship" }), page)!.employmentType).toBe("INTERN");
    expect(jobPostingLd(job({ job_type: "Volunteer" }), page)!.employmentType).toBe("VOLUNTEER");
  });

  it("never names a careers or recruitment host as the employer's website", () => {
    // The UN Secretariat's known hosts are careers.un.org and inspira.un.org: neither is its website.
    const ld = jobPostingLd(job({ org_name: "United Nations Secretariat", org_short: "UN" }), page)!;
    expect(ld.hiringOrganization).toEqual({ "@type": "Organization", name: "United Nations Secretariat" });
  });
});
