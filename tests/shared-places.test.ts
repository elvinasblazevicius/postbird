import { describe, expect, it } from "vitest";
import { countriesInLocation, locationPatterns, normalizePlace } from "@/lib/country-match";
import { locationLabel } from "@/lib/site";

const job = (o: Partial<{ city: string | null; country_code: string | null; location_text: string | null }>) =>
  ({ city: null, country_code: null, location_text: null, is_remote: false, ...o });

describe("places shared by two countries (Abyei)", () => {
  it("is labelled with both countries", () => {
    expect(locationLabel(job({ location_text: "Abyei" }))).toBe("Abyei (Sudan/South Sudan)");
    expect(locationLabel(job({ city: "Abyei" }))).toBe("Abyei (Sudan/South Sudan)");
  });
  it("keeps a country the listing gives", () => {
    expect(locationLabel(job({ location_text: "Abyei, Sudan" }))).toBe("Abyei, Sudan");
    expect(locationLabel(job({ city: "Abyei", country_code: "SS" }))).toBe("Abyei, South Sudan");
  });
  it("is found by the filters of both countries", () => {
    expect(countriesInLocation("Abyei").sort()).toEqual(["SD", "SS"]);
    for (const code of ["SD", "SS"]) {
      const p = locationPatterns([code])!;
      const text = normalizePlace("Abyei").replace(new RegExp(p.strip, "g"), " ");
      expect(new RegExp(p.match).test(text)).toBe(true);
    }
  });
  it("leaves other places alone", () => {
    expect(locationLabel(job({ city: "Juba", country_code: "SS" }))).toBe("Juba, South Sudan");
    expect(countriesInLocation("Juba, South Sudan")).toEqual(["SS"]);
  });
});
