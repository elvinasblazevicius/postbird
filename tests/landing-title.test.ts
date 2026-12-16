import { describe, expect, it } from "vitest";
import { landingMetadata } from "@/lib/landing";

// Page 2 onwards of a hub page is indexable with its own canonical, so it needs its own title.
describe("landingMetadata page titles", () => {
  const base = { title: "WHO jobs — 40 open vacancies", description: "d", path: "/organizations/who", count: 40 };
  it("adds the page number from page 2", () => {
    const m = landingMetadata({ ...base, filters: { page: 2 } });
    expect(m.title).toBe("WHO jobs — 40 open vacancies — page 2");
    expect((m.openGraph as { title?: string }).title).toBe("WHO jobs — 40 open vacancies — page 2");
  });
  it("leaves page 1 as it was", () => {
    expect(landingMetadata({ ...base, filters: {} }).title).toBe(base.title);
    expect(landingMetadata({ ...base, filters: { page: 1 } }).title).toBe(base.title);
  });
});
