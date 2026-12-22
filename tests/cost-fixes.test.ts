import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const read = (p: string) => readFileSync(path.join(__dirname, "..", p), "utf8");

describe("the consent-region question (/api/geo)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** A browser's cookie jar, enough for document.cookie: setting adds or replaces one cookie. */
  function jar() {
    const cookies = new Map<string, string>();
    return {
      get cookie() { return [...cookies].map(([k, v]) => `${k}=${v}`).join("; "); },
      set cookie(c: string) { const [kv] = c.split(";"); const [k, v] = kv.split("="); cookies.set(k.trim(), v); },
    };
  }

  it("is asked once for the whole browser session, not once per tab or per caller", async () => {
    const doc = jar();
    const fetch = vi.fn(async () => new Response(JSON.stringify({ country: "DE", consentRequired: true })));
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", { location: { protocol: "https:" }, sessionStorage: undefined });
    vi.stubGlobal("fetch", fetch);
    const ads = await import("@/components/ads");
    // The cookie notice and the checkout's warm-up ask at the same moment: one request.
    const [a, b] = await Promise.all([ads.consentRegion(), ads.consentRegion()]);
    expect([a, b]).toEqual([true, true]);
    expect(fetch).toHaveBeenCalledTimes(1);
    // Kept as a session cookie, which every tab of this browser shares.
    expect(doc.cookie).toBe("gch_geo=1");
    // Another tab (a fresh copy of the page's code, the same cookies): no request.
    vi.resetModules();
    const other = await import("@/components/ads");
    expect(await other.consentRegion()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("asks again on the next page load when the question failed", async () => {
    const doc = jar();
    const fetch = vi.fn(async () => { throw new Error("offline"); });
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", { location: { protocol: "https:" } });
    vi.stubGlobal("fetch", fetch);
    const ads = await import("@/components/ads");
    expect(await ads.consentRegion()).toBe(true);
    expect(doc.cookie).toBe("");
    expect(await ads.consentRegion()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("writes a session cookie (no expiry) and reads it back", async () => {
    const { geoCookie, geoFromCookie } = await import("@/components/ads");
    expect(geoCookie({ consentRequired: false }, true)).toBe("gch_geo=0; Path=/; SameSite=Lax; Secure");
    expect(geoCookie({ consentRequired: true }, false)).not.toMatch(/expires|max-age/i);
    expect(geoFromCookie("a=1; gch_geo=0")).toEqual({ consentRequired: false });
    expect(geoFromCookie("gch_geo=1")).toEqual({ consentRequired: true });
    expect(geoFromCookie("gch_geo=x; b=2")).toBeNull();
  });
});

describe("prefetching", () => {
  it("is off for the long lists of links and the alerts link (each prefetch of a server-rendered page is a server call)", () => {
    const footer = read("src/components/site-footer.tsx");
    expect(footer.match(/<Link /g)?.length).toBeGreaterThan(20);
    expect(footer.match(/<Link (?!prefetch=\{false\})/g)).toBeNull();
    expect(read("src/components/job-card.tsx")).toContain("<Link prefetch={false} href={href}");
    expect(read("src/components/site-nav.tsx")).toMatch(/<Link\s+prefetch=\{false\}\s+href="\/alerts"/);
    // The main header links (pages served from the CDN) keep it.
    expect(read("src/components/nav-link.tsx")).not.toContain("prefetch");
  });
});
