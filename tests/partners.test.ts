import { describe, expect, it } from "vitest";
import { partnerFor } from "@/lib/partners";

const job = (o: Partial<{ title: string; job_type: string | null; is_remote: boolean | null; local_only: boolean | null }>) =>
  ({ title: "Programme Officer", job_type: null, is_remote: false, local_only: false, ...o });

describe("partner offers on vacancy pages", () => {
  it("offers health cover on consultancies and internships abroad", () => {
    expect(partnerFor(job({ job_type: "Consultancy" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ title: "International Consultant – Gender Assessment" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ title: "Consultor/a nacional" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ title: "Internship – Communications" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ job_type: "Traineeship" }))?.id).toBe("safetywing");
  });
  it("offers nothing to staff posts, local-only posts or remote work", () => {
    expect(partnerFor(job({}))).toBeNull();
    expect(partnerFor(job({ job_type: "Consultancy", local_only: true }))).toBeNull();
    expect(partnerFor(job({ job_type: "Consultancy", is_remote: true }))).toBeNull();
    expect(partnerFor(job({ title: "Consultancy Services Manager" }))?.id).toBe("safetywing");
    expect(partnerFor(job({ title: "Internal Auditor" }))).toBeNull();
  });
});

describe("partner offer wording", () => {
  it("speaks to interns and consultants separately", () => {
    const intern = job({ job_type: "Internship" });
    const consult = job({ job_type: "Consultancy" });
    expect(partnerFor(intern)!.copy(intern).title).toBe("Health insurance for your internship");
    expect(partnerFor(consult)!.copy(consult).title).toBe("Health insurance for your consultancy");
  });
});
