import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { looksBuiltByScript, visibleTextLength } from "@/lib/feeds/rendered-page";

describe("pages built with JavaScript", () => {
  it("spots an empty shell that loads scripts", () => {
    expect(looksBuiltByScript('<html><body><div id="root"></div><script src="/app.js"></script></body></html>')).toBe(true);
  });
  it("leaves a page with real text alone", () => {
    const text = "Programme Officer, Nairobi. ".repeat(20);
    expect(looksBuiltByScript(`<html><body><p>${text}</p><script>1</script></body></html>`)).toBe(false);
  });
  it("doesn't count script or style text as visible", () => {
    expect(visibleTextLength("<style>p{color:red}</style><script>var a = 'long text here'</script><p>Hi</p>")).toBe(2);
  });
});

describe("the headless browser and refusing websites (second audit, high 1e)", () => {
  // A real Chromium where Playwright is installed (the scheduled import's machine, and here); skipped elsewhere.
  const req = createRequire(__filename);
  const hasBrowser = (() => { try { req.resolve("playwright"); return true; } catch { return false; } })();
  it.skipIf(!hasBrowser)("a 403 or 429 is reported as a refusal, and nothing is requested from a refused website", async () => {
    const { createServer } = await import("node:http");
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(`${req.headers.host?.split(":")[0]}${req.url}`);
      if (req.url === "/blocked") { res.writeHead(429, { "retry-after": "600", "content-type": "text/html" }); res.end("<html><body>Too many</body></html>"); return; }
      if (req.url === "/data") { res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" }); res.end("{}"); return; }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<html><body><main><p>${"Programme Officer, Nairobi. ".repeat(20)}</p></main><script>fetch("http://localhost:${(server.address() as { port: number }).port}/data").catch(() => {});</script></body></html>`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const refusals: { url: string; status: number; retryAfter: string | null }[] = [];
    const { openRenderer } = await import("@/lib/feeds/rendered-page");
    const renderer = await openRenderer({
      load: async () => req("playwright"),
      refused: (url) => url.startsWith(`http://localhost:${port}/`) || url.endsWith("/refused-page"),
      onRefused: (url, status, retryAfter) => { refusals.push({ url, status, retryAfter }); },
    });
    try {
      expect(renderer).not.toBeNull();
      expect(await renderer!.render(`http://127.0.0.1:${port}/blocked`)).toBeNull();
      expect(refusals).toEqual([{ url: `http://127.0.0.1:${port}/blocked`, status: 429, retryAfter: "600" }]);
      // A refused website: no request at all.
      expect(await renderer!.render(`http://127.0.0.1:${port}/refused-page`)).toBeNull();
      expect(seen).not.toContain("127.0.0.1/refused-page");
      // A page whose script asks a refused website: the page is read, the script's request never leaves.
      expect(await renderer!.render(`http://127.0.0.1:${port}/ok`)).toMatch(/Programme Officer/);
      expect(seen.filter((s) => s.endsWith("/data"))).toEqual([]);
    } finally {
      await renderer?.close();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
  }, 60_000);
});
