import { describe, expect, it } from "vitest";
import { PARTNERS, partnerFor } from "@/lib/partners";

const job = (o: Partial<{ title: string; job_type: string | null; is_remote: boolean | null; local_only: boolean | null; grade: string | null; country_code: string | null }>) =>
  ({ title: "Programme Officer", job_type: null, is_remote: false, local_only: false, grade: null, country_code: "CH", ...o });

describe("partner offers on vacancy pages", () => {
  it("offers health cover on consultancies and internships abroad", () => {
    expect(partnerFor(job({ job_type: "Consultancy" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ title: "International Consultant – Gender Assessment" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ title: "Consultor/a nacional" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ title: "Internship – Communications" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ job_type: "Traineeship" }))?.id).toBe("safetywing");
  });
  it("offers Wise to staff posts abroad and remote work, nothing to local-only posts", () => {
    expect(partnerFor(job({}))?.id).toBe("wise");
    expect(partnerFor(job({ job_type: "Consultancy", is_remote: true }))?.id).toBe("wise");
    expect(partnerFor(job({ title: "Internal Auditor" }))?.id).toBe("wise");
    expect(partnerFor(job({ title: "Consultancy Services Manager" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ job_type: "Consultancy", local_only: true }))).toBeNull();
    expect(partnerFor(job({ local_only: true }))).toBeNull();
  });
  it("leaves out local posts found by grade or title, and remote internships", () => {
    expect(partnerFor(job({ grade: "G-5" }))).toBeNull();
    expect(partnerFor(job({ grade: "NO-B" }))).toBeNull();
    expect(partnerFor(job({ title: "National Consultant – Water Policy" }))).toBeNull();
    expect(partnerFor(job({ grade: "P-3" }))?.id).toBe("wise");
    expect(partnerFor(job({ job_type: "Internship", is_remote: true }))).toBeNull();
    expect(partnerFor(job({ job_type: "Volunteer", is_remote: true }))).toBeNull();
    expect(partnerFor(job({ title: "Online UN Volunteer – Translator", is_remote: true }))).toBeNull();
  });
  it("leaves Wise out of countries where it doesn't offer its services", () => {
    // Nor SafetyWing: countries at war or under do-not-travel warnings get no insurance offer.
    expect(partnerFor(job({ country_code: "SS" }))).toBeNull();
    expect(partnerFor(job({ country_code: "AF" }))).toBeNull();
    expect(partnerFor(job({ country_code: "IR" }))).toBeNull();
    expect(partnerFor(job({ country_code: "CU", job_type: "Consultancy" }))).toBeNull();
    // Where Wise isn't offered but SafetyWing fits, the page offers SafetyWing.
    expect(partnerFor(job({ country_code: "CG" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ country_code: "SS", is_remote: true }))?.id).toBe("wise");
    expect(partnerFor(job({ country_code: "KE" }))?.id).toBe("wise");
  });
});

describe("partner offers in search results", () => {
  const sw = PARTNERS.find((p) => p.id === "safetywing")!;
  it("shows SafetyWing after any post abroad or remote job, not only consultancies", () => {
    expect(sw.fits(job({}))).toBe(true);
    expect(sw.fits(job({ grade: "P-3" }))).toBe(true);
    expect(sw.fits(job({ is_remote: true }))).toBe(true);
    expect(sw.fits(job({ job_type: "Consultancy" }))).toBe(true);
    expect(sw.fits(job({ local_only: true }))).toBe(false);
    expect(sw.fits(job({ grade: "G-5" }))).toBe(false);
    expect(sw.fits(job({ job_type: "Internship", is_remote: true }))).toBe(false);
    expect(sw.fits(job({ job_type: "Volunteer", is_remote: true }))).toBe(false);
    expect(sw.fits(job({ country_code: "IR" }))).toBe(false);
    expect(sw.fits(job({ country_code: "SD", job_type: "Consultancy" }))).toBe(false);
    expect(sw.fits(job({ country_code: "KE", job_type: "Consultancy" }))).toBe(true);
    expect(sw.fits(job({ country_code: "IR", is_remote: true }))).toBe(true);
  });
  it("words SafetyWing for staff posts and remote work", () => {
    expect(sw.copy(job({})).title).toBe("Traveling for this job?");
    expect(sw.copy(job({}), true).title).toBe("Traveling abroad for work?");
    expect(sw.copy(job({ is_remote: true })).title).toBe("Working remotely while you travel?");
    expect(sw.copy(job({ job_type: "Consultancy", is_remote: true })).title).toBe("Travel medical insurance for your consultancy");
  });
});

describe("partner offer wording", () => {
  it("speaks to interns and consultants separately", () => {
    const intern = job({ job_type: "Internship" });
    const consult = job({ job_type: "Consultancy" });
    expect(partnerFor(intern)!.copy(intern).title).toBe("Travel medical insurance for your internship");
    expect(partnerFor(consult)!.copy(consult).title).toBe("Travel medical insurance for your consultancy");
  });
  it("speaks to remote workers and people moving separately", () => {
    const remote = job({ is_remote: true });
    const abroad = job({});
    expect(partnerFor(remote)!.copy(remote).title).toBe("Paid in another currency?");
    expect(partnerFor(abroad)!.copy(abroad).title).toBe("Moving for this job?");
    expect(partnerFor(abroad)!.copy(abroad, true).title).toBe("Moving abroad for work?");
  });
});
