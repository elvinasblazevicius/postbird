import sharp from "sharp";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { KNOWN_ORGS } from "@/config/organizations";
import { findLogo, iconLinks, isPublicAddress, logoPng, STORED } from "@/lib/feeds/logo-image";
import { isLogoProtected, knownOrg, LOGO_DIR, logoFile } from "@/lib/feeds/logos";

const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`);
const wheel = Array.from({ length: 12 }, (_, i) => `<path d="M50 50 L${50 + 45 * Math.cos(i / 1.9)} ${50 + 45 * Math.sin(i / 1.9)} A45 45 0 0 1 ${50 + 45 * Math.cos(i / 1.9 + 0.2)} ${50 + 45 * Math.sin(i / 1.9 + 0.2)}Z" fill="${i % 2 ? "#0a4fa8" : "#d1242f"}"/>`).join("");
const drawn = (px: number) => sharp(svg(100, 100, wheel), { density: 72 * (px / 100) }).png().toBuffer();
const size = async (b: Uint8Array | null) => { const m = await sharp(Buffer.from(b!)).metadata(); return [m.width, m.height]; };

describe("only sharp logos", () => {
  it("takes a vector, drawn at the stored size, and a large picture", async () => {
    expect(Math.max(...(await size(await logoPng(svg(24, 24, wheel.replace(/50/g, "12")))) as number[]))).toBeGreaterThan(100);
    expect(Math.max(...(await size(await logoPng(await drawn(400))) as number[]))).toBe(STORED);
  });

  it("refuses a small picture, and a small one enlarged (smoothly or in blocks)", async () => {
    expect(await logoPng(await drawn(48))).toBeNull();
    const small = await drawn(24);
    for (const kernel of ["cubic", "nearest"] as const) expect([kernel, await logoPng(await sharp(small).resize(192, 192, { kernel }).png().toBuffer())]).toEqual([kernel, null]);
  });

  it("refuses white on nothing, a long wordmark, and what isn't a picture", async () => {
    expect(await logoPng(svg(100, 100, '<circle cx="50" cy="50" r="40" fill="#fff"/>'))).toBeNull();
    expect(await logoPng(svg(600, 60, '<rect width="600" height="60" fill="#0a4fa8"/>'))).toBeNull();
    expect(await logoPng(Buffer.from("<html>not found</html>"))).toBeNull();
  });

  it("cuts an empty margin but keeps a coloured ground", async () => {
    const [w, h] = await size(await logoPng(svg(300, 100, wheel)));
    expect(Math.abs(w! / h! - 1)).toBeLessThan(0.1);
    expect(await size(await logoPng(svg(100, 100, `<rect width="100" height="100" fill="#0a4fa8"/><circle cx="50" cy="50" r="12" fill="#fff"/>`)))).toEqual([STORED, STORED]);
  });

  it("refuses a vector with a picture inside, and gives up on one that takes too long to draw", async () => {
    expect(await logoPng(svg(100, 100, `${wheel}<image href="https://example.org/a.png" width="10" height="10"/>`))).toBeNull();
    const started = Date.now();
    expect(await logoPng(svg(1000, 1000, Array.from({ length: 4000 }, (_, i) => `<rect style="filter:blur(40px)" x="${i % 900}" y="${i % 800}" width="600" height="600" fill="#0a4fa8"/>`).join("")))).toBeNull();
    expect(Date.now() - started).toBeLessThan(14_000);
  }, 20_000);

  it("reads the large icons a page names, best first", () => {
    const html = `<link rel="icon" href="/favicon.ico"><link rel="icon" type="image/png" sizes="32x32" href="/32.png"><link rel="apple-touch-icon" href="/touch.png">
      <link rel="mask-icon" href="/mask.svg"><link rel="icon" href="/logo.svg?a=1&amp;b=2"><link rel="icon" sizes="192x192" href="//cdn.example/192.png"><link rel="stylesheet" href="/icon.css">`;
    expect(iconLinks(html, "https://www.example.org/en/")).toEqual(["https://www.example.org/logo.svg?a=1&b=2", "https://cdn.example/192.png", "https://www.example.org/touch.png"]);
  });

  it("every kept logo is a sharp PNG of a known employer, and never a protected emblem", async () => {
    const files = (await readdir(LOGO_DIR)).filter((f) => f !== "README.md");
    expect(files.length).toBeGreaterThan(120);
    const byFile = new Map(KNOWN_ORGS.map((o) => [logoFile(o), o]));
    for (const f of files) {
      const o = byFile.get(f);
      expect([f, !!o]).toEqual([f, true]);
      expect([f, isLogoProtected({ name: o!.name, short_name: o!.short, domains: o!.domains })]).toEqual([f, false]);
      const meta = await sharp(path.join(LOGO_DIR, f)).metadata();
      expect([f, meta.format, Math.max(meta.width!, meta.height!) >= 85, Math.max(meta.width!, meta.height!) <= STORED]).toEqual([f, "png", true, true]);
    }
  });
});

describe("which employer a logo belongs to", () => {
  it("goes by name, never by a link alone", () => {
    const of = (name: string, short_name: string | null, website: string | null) => knownOrg({ name, short_name, website })?.name;
    expect(of("UN Volunteers", "UNV", null)).toBe("UN Volunteers");
    expect(of("United Nations Volunteers", null, null)).toBe("UN Volunteers");
    expect(of("UN Volunteers Programme", "UNV", "unv.org")).toBe("UN Volunteers");
    expect(of("Rescue Global", null, "rescue.org")).toBeUndefined();
    expect(of("Rescue Global", "IRC", null)).toBeUndefined();
  });
});

describe("looking online", () => {
  const real = globalThis.fetch;
  afterEach(() => { globalThis.fetch = real; });
  const answers = (fn: (url: string) => Response) => {
    const asked: string[] = [];
    globalThis.fetch = (async (u: string | URL) => { asked.push(String(u)); return fn(String(u)); }) as typeof fetch;
    return asked;
  };
  const soon = () => Date.now() + 20_000;

  it("asks public https addresses only", () => {
    expect(["https://www.unicef.org/a.png", "https://icons.example.co.uk/"].map(isPublicAddress)).toEqual([true, true]);
    expect(["http://a.org/", "https://127.0.0.1/", "https://169.254.169.254/x", "https://[::1]/", "https://localhost/", "https://db.internal/", "https://a.org:8080/", "https://u:p@a.org/", "https://2130706433/", "file:///etc/passwd"].filter(isPublicAddress)).toEqual([]);
  });

  it("a site that is down, busy or lets no robot in says nothing about its logo", async () => {
    for (const status of [403, 406, 429, 503]) {
      answers((u) => new Response(null, { status: u.includes("google") ? 404 : status }));
      expect([status, await findLogo("example.org", soon())]).toEqual([status, { logo: null, asked: false }]);
    }
    answers((u) => (u === "https://www.example.org/" ? new Response("<html></html>") : new Response(null, { status: 404 })));
    expect(await findLogo("example.org", soon())).toEqual({ logo: null, asked: true });
  });

  it("never follows a site to a protected emblem or an internal address", async () => {
    const refuse = (host: string) => /icrc/.test(host);
    let asked = answers((u) => (u.includes("example.org") ? Response.redirect("https://www.icrc.org/en", 302) : new Response(null, { status: 404 })));
    expect(await findLogo("example.org", soon(), refuse)).toEqual({ logo: null, asked: true });
    expect(asked).toEqual(["https://www.example.org/"]);
    asked = answers((u) => (u === "https://www.example.org/" ? new Response('<link rel="icon" sizes="192x192" href="http://169.254.169.254/i.png"><link rel="icon" sizes="180x180" href="https://cdn.icrc.org/i.png">') : new Response(null, { status: 404 })));
    await findLogo("example.org", soon(), refuse);
    expect(asked.filter((u) => /169\.254|icrc/.test(u))).toEqual([]);
    expect(asked.filter((u) => u.includes("google"))).toEqual([]); // nor is that site's emblem taken from elsewhere
  });

  it("stops reading a reply that is too large", async () => {
    let sent = 0;
    const endless = () => new Response(new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(1_000_000)); } }));
    answers((u) => (u.includes("example.org") ? endless() : new Response(null, { status: 404 })));
    await findLogo("example.org", soon());
    expect(sent).toBeLessThan(20);
  });
});
