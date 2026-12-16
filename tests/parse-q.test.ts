import { describe, expect, it } from "vitest";
import { parseFilters } from "@/lib/jobs";

// Before the page's scripts have loaded (or without them), the keyword box sends what was typed
// and the keywords already chosen as separate "q" values (src/components/keyword-field.tsx).
describe("several q values", () => {
  it("are read as one keyword list", () => {
    expect(parseFilters({ q: ["nurse", "midwife, doctor"] }).q).toBe("nurse, midwife, doctor");
  });
  it("skip empty ones", () => {
    expect(parseFilters({ q: ["", "nurse"] }).q).toBe("nurse");
    expect(parseFilters({ q: ["", " "] }).q).toBeUndefined();
  });
  it("drop a keyword sent twice, ignoring case", () => {
    expect(parseFilters({ q: ["nurse", "Nurse, midwife"] }).q).toBe("nurse, midwife");
  });
  it("leave a single value as it was", () => {
    expect(parseFilters({ q: "data analyst" }).q).toBe("data analyst");
  });
});
