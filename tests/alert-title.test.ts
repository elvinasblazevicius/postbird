import { describe, expect, it } from "vitest";
import { alertButtonTitle } from "@/lib/alert-title";

describe("the alert button's words", () => {
  it("names a landing page's vacancies, a search, or everything", () => {
    expect(alertButtonTitle(0, "new remote jobs", true)).toBe("new remote jobs");
    expect(alertButtonTitle(2, "new remote jobs", true)).toBe("new jobs for this search");
    expect(alertButtonTitle(1, undefined, true)).toBe("new jobs for this search");
    expect(alertButtonTitle(0, undefined, false)).toBe("all new vacancies");
    // A landing page without words of its own ("Other" jobs) still never offers everything.
    expect(alertButtonTitle(0, undefined, true)).toBe("new jobs for this search");
  });
});
