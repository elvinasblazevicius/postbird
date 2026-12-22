import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { KNOWN_ORGS } from "@/config/organizations";
import { iconLinks, logoPng, STORED } from "@/lib/feeds/logo-image";
import { isLogoProtected } from "@/lib/feeds/logos";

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

  it("cuts an empty margin but keeps a coloured ground, and can take only the symbol a wide logo starts with", async () => {
    const wide = svg(500, 100, `${wheel}<rect x="130" y="30" width="360" height="40" fill="#111"/>`);
    expect(await logoPng(wide)).toBeNull();
    const [w, h] = await size(await logoPng(wide, true));
    expect(Math.abs(w! / h! - 1)).toBeLessThan(0.1);
    expect(await size(await logoPng(svg(100, 100, `<rect width="100" height="100" fill="#0a4fa8"/><circle cx="50" cy="50" r="12" fill="#fff"/>`)))).toEqual([STORED, STORED]);
  });

  it("reads the large icons a page names, best first", () => {
    const html = `<link rel="icon" href="/favicon.ico"><link rel="icon" type="image/png" sizes="32x32" href="/32.png"><link rel="apple-touch-icon" href="/touch.png">
      <link rel="mask-icon" href="/mask.svg"><link rel="icon" href="/logo.svg?a=1&amp;b=2"><link rel="icon" sizes="192x192" href="//cdn.example/192.png"><link rel="stylesheet" href="/icon.css">`;
    expect(iconLinks(html, "https://www.example.org/en/")).toEqual(["https://www.example.org/logo.svg?a=1&b=2", "https://cdn.example/192.png", "https://www.example.org/touch.png"]);
  });

  it("no protected emblem is chosen by hand", () => {
    const chosen = KNOWN_ORGS.filter((o) => o.logo);
    expect(chosen.length).toBeGreaterThan(30);
    expect(chosen.filter((o) => isLogoProtected({ name: o.name, short_name: o.short, domains: o.domains }) || !o.logo!.url.startsWith("https://")).map((o) => o.name)).toEqual([]);
  });
});
