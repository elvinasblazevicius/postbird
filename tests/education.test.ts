import { describe, expect, it } from "vitest";
import { checkEducation, educationExcerpt } from "@/lib/feeds/education";
import { educationLabel } from "@/lib/education-label";

const UN = "Responsibilities: lead the team.\nEducation: Advanced university degree (Master's degree or equivalent) in economics. A first-level university degree in combination with two additional years of qualifying experience may be accepted in lieu of the advanced university degree.\nExperience: five years.";

describe("education on cards", () => {
  it("keeps only the passages about degrees, and none when the text names none", () => {
    const filler = "Our mission is to protect children. ".repeat(80);
    const x = educationExcerpt(`${filler}\n${UN}\n${filler}`)!;
    expect(x).toContain("Advanced university degree");
    expect(x.length).toBeLessThan(1500);
    expect(educationExcerpt("Drive the car safely. Five years of experience.")).toBeNull();
  });

  it("keeps a level only when its quote is in the text and names that level", () => {
    expect(checkEducation({ level: "Master's", quote: "Advanced university degree (Master's degree or equivalent)" }, UN)).toBe("Master's");
    // Quote not in the text.
    expect(checkEducation({ level: "Master's", quote: "Master's degree in public health" }, UN)).toBeNull();
    // Quote in the text, but it doesn't name the level given.
    expect(checkEducation({ level: "PhD", quote: "Advanced university degree" }, UN)).toBeNull();
    // Not a known level.
    expect(checkEducation({ level: "Diploma", quote: "Advanced university degree" }, UN)).toBeNull();
    expect(checkEducation({ level: null, quote: null }, UN)).toBeNull();
    expect(checkEducation({ level: "Secondary", quote: "Completion of secondary education" }, "Education: Completion of secondary education is required.")).toBe("Secondary");
  });

  it("labels each level for the card", () => {
    expect(educationLabel("Master's")).toBe("Master's degree");
    expect(educationLabel("Secondary")).toBe("Secondary school");
    expect(educationLabel(null)).toBeNull();
    expect(educationLabel("something else")).toBeNull();
  });
});
