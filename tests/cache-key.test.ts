import { describe, expect, it } from "vitest";
import { CACHE_KEY_PARAMS } from "../next.config";
import { parseFilters } from "@/lib/jobs";
import { searchFromAlertStep } from "@/lib/saved-searches";

/** A query-string object that notes every parameter read from it. */
function recording(values: Record<string, string> = {}) {
  const read = new Set<string>();
  const sp = new Proxy(values, {
    get(target, key) {
      if (typeof key === "string") read.add(key);
      return typeof key === "string" ? target[key] : undefined;
    },
    has: () => true,
    ownKeys: (target) => Reflect.ownKeys(target),
  });
  return { sp, read };
}

describe("CDN cache key", () => {
  it("lists every query parameter the search filters read (a missing one would make different pages share a cache entry)", () => {
    const { sp, read } = recording();
    parseFilters(sp);
    const missing = [...read].filter((k) => !CACHE_KEY_PARAMS.includes(k));
    expect(missing).toEqual([]);
    expect(read.size).toBeGreaterThan(15);
  });
  it("lists the trial page's parameters, in both of its modes", () => {
    for (const values of [{}, { step: "watch" }] as Record<string, string>[]) {
      const { sp, read } = recording(values);
      searchFromAlertStep(sp);
      expect([...read].filter((k) => !CACHE_KEY_PARAMS.includes(k))).toEqual([]);
    }
  });
  it("leaves ad and campaign tags out, so ad clicks share the cached page", () => {
    for (const k of ["fbclid", "gclid", "msclkid", "utm_source", "utm_campaign", "utm_medium", "utm_content"]) expect(CACHE_KEY_PARAMS).not.toContain(k);
    expect(CACHE_KEY_PARAMS).toContain("_rsc");
  });
});
