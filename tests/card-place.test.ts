import { describe, expect, it } from "vitest";
import { gradeHint } from "@/lib/grades";
import { locationLabel, NOT_SPECIFIED } from "@/lib/site";

const at = (o: Partial<{ city: string | null; country_code: string | null; location_text: string | null; is_remote: boolean | null }>) =>
  locationLabel({ city: null, country_code: null, location_text: null, is_remote: null, ...o });

describe("the place on a job card", () => {
  it("adds the country to a known duty station given alone, accents or not", () => {
    expect(at({ location_text: "Genève" })).toBe("Genève, Switzerland");
    expect(at({ city: "Naqoura" })).toBe("Naqoura, Lebanon");
  });
  it("doesn't show an office unit as a place", () => {
    expect(at({ location_text: "Physics Section, NAPC" })).toBe(NOT_SPECIFIED);
    expect(at({ location_text: "Network and Telecommunications Unit, MTIT", is_remote: true })).toBe("Remote");
  });
  it("tidies repeated and split places", () => {
    expect(at({ location_text: "Multiple Duty Station, Multiple Duty Station" })).toBe("Multiple duty stations");
    expect(at({ location_text: "Leste-Dili, Timor" })).toBe("Dili, Timor-Leste");
    expect(at({ city: "Geneva", country_code: "CH" })).toBe("Geneva, Switzerland");
    // Regions called departments, and units at a named place, are places.
    expect(at({ location_text: "Artibonite Department, Haiti" })).toBe("Artibonite Department, Haiti");
    expect(at({ location_text: "Procurement Unit, Nairobi" })).toBe("Procurement Unit, Nairobi");
  });
});

describe("grades in plain words", () => {
  it("explains the common grade families", () => {
    expect(gradeHint("P-4")).toMatch(/Professional, internationally recruited; usually 7\+ years/);
    expect(gradeHint("NO-B")).toMatch(/National Officer/);
    expect(gradeHint("G-6")).toMatch(/General Service/);
    expect(gradeHint("LICA-7")).toMatch(/locally/);
    expect(gradeHint("XYZ")).toBe("XYZ: the employer's own grade");
  });
});
