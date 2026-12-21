import { describe, expect, it } from "vitest";
import { daysUntil, isLastHours } from "@/lib/site";
import { closesLead } from "@/lib/deadline-words";
import { parseFilters } from "@/lib/jobs";
import { gradeFromWord } from "@/lib/search-intent";
import { CACHE_KEY_PARAMS } from "../next.config";
import { applicationDeadline } from "@/lib/feeds/tidy";

describe("pre-deploy fixes", () => {
  it("counts days by the UTC calendar (the 06:23 UTC emails never get a day too many)", () => {
    const at = new Date("2026-12-22T06:23:00Z"); // still 21 Dec in US Pacific time
    expect(daysUntil("2026-12-22", at)).toBe(0);
    expect(daysUntil("2026-12-23", at)).toBe(1);
    // Closed by UTC but still listed (its day hasn't ended in US Pacific time): last hours, "Closes today".
    expect(daysUntil("2026-12-21", at)).toBe(0);
    expect(daysUntil("2026-12-20", at)).toBe(-2);
  });

  it("says 'Closing now' in a vacancy's last hours, never 'Closed' while it is listed", () => {
    const at = new Date("2026-12-22T06:23:00Z");
    expect(isLastHours("2026-12-21", at)).toBe(true);
    expect(isLastHours("2026-12-22", at)).toBe(false);
    expect(isLastHours("2026-12-20", at)).toBe(false);
    expect(closesLead(-1, "card", true)).toBe("Closing now");
    expect(closesLead(-1, "card")).toBe("Closed");
  });

  it("reads GS-6 as G-6, as listings store it", () => {
    expect(parseFilters({ grade: "GS-6" }).grade).toEqual(["G-6"]);
    expect(gradeFromWord("gs6")).toBe("G-6");
    expect(gradeFromWord("g6")).toBe("G-6");
  });

  it("takes a past closing date only from an application's own label", () => {
    expect(applicationDeadline("Application deadline: see the website. Report deadline: 10 December 2026.")).toBeNull();
    expect(applicationDeadline("Deliverable 1: Inception report. Deadline: 20 November 2026.")).toBeNull();
    expect(applicationDeadline("Closing date: 3 December 2026. Apply online.")).toBe("2026-12-03");
  });

  it("keys the cached trial page on the chosen plan", () => {
    expect(CACHE_KEY_PARAMS).toContain("plan");
  });
});
