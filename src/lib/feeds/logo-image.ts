/**
 * An employer's logo as a sharp picture for the cards' tile, or none: only good sources count (a vector, or at least
 * MIN_SOURCE pixels on its longer side), looked for on the employer's own website first, then at Google's icon service.
 * (The big employers' logos are files: logos.ts.)
 * A blurry or tiny icon is worse than the initials. Run by the import only (it needs `sharp`, which is deliberately
 * not bundled into the website: see loadSharp).
 */
import { execFile } from "node:child_process";

/** Smallest source accepted: the tile shows 60 CSS pixels, so twice that on a sharp screen. */
export const MIN_SOURCE = 120;
/** Every logo is stored at this size (longer side), cut to its own edges, so all fill their tiles alike. */
export const STORED = 160;

/** Below this difference from its own 40-pixel version, a picture has no more detail than that. */
const SOFT = 17;
/** The longest a vector may take to draw. */
const DRAW_MS = 10_000;

const UA = "Mozilla/5.0 (compatible; 193FlagsBot/1.0; +https://193flags.com/about)";

/** Whether an address may be asked: https, a public host name (never an IP address or an internal name). Pure, so it is unit-tested. */
export function isPublicAddress(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.port && !u.username && /^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/i.test(u.hostname) && !/\.(local|internal|localhost|lan|home\.arpa)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/**
 * `ok` false: the site couldn't be asked (busy, unreachable, no robots let in), which says nothing about its logo.
 * `refused`: it leads to an address whose emblem must never be used.
 */
type Got = { ok: boolean; body: Uint8Array | null; url: string; refused?: boolean };

/** Every step of a redirect is checked before it is asked, and reading stops at `maxBytes` (unpacked). */
async function get(address: string, timeoutMs: number, maxBytes: number, refuse: (host: string) => boolean): Promise<Got> {
  let url = address.replace(/^http:/, "https:");
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    for (let step = 0; step < 6; step++) {
      if (!isPublicAddress(url)) return { ok: true, body: null, url };
      if (refuse(new URL(url).hostname)) return { ok: true, body: null, url, refused: true };
      const res = await fetch(url, { signal, redirect: "manual", headers: { "user-agent": UA, accept: "*/*" } });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (next || !res.ok) await res.body?.cancel().catch(() => {});
      if (next) { url = new URL(next, url).href.replace(/^http:/, "https:"); continue; }
      if (!res.ok) return { ok: res.status === 404 || res.status === 410, body: null, url };
      const parts: Uint8Array[] = [];
      let size = 0;
      const reader = res.body?.getReader();
      for (let r = await reader?.read(); r && !r.done; r = await reader!.read()) {
        size += r.value.byteLength;
        if (size > maxBytes) { await reader!.cancel().catch(() => {}); return { ok: true, body: null, url }; }
        parts.push(r.value);
      }
      return { ok: true, body: new Uint8Array(Buffer.concat(parts)), url };
    }
    return { ok: false, body: null, url };
  } catch {
    return { ok: false, body: null, url };
  }
}

/** The icons a page names, best first: the phone-size ones (made to be shown large), vectors, then by stated size. Pure, so it is unit-tested. */
export function iconLinks(html: string, base: string): string[] {
  const found: { url: string; rank: number }[] = [];
  for (const [tag] of html.slice(0, 400_000).matchAll(/<link\b[^<>]{0,1000}>/gi)) {
    const rel = /\brel=["']?([^"'>]+)/i.exec(tag)?.[1].toLowerCase() ?? "";
    const href = /\bhref=(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/i.exec(tag)?.slice(1).find(Boolean);
    // "mask-icon" is a one-colour silhouette.
    if (!href || !/\bicon\b/.test(rel.replace("apple-touch-icon", "icon")) || rel.includes("mask-icon")) continue;
    const size = Number(/\bsizes=["']?(\d+)x/i.exec(tag)?.[1] ?? 0);
    const svg = /\.svg(?:$|\?)/i.test(href) || /image\/svg/i.test(tag);
    try { found.push({ url: new URL(href.replace(/&amp;/g, "&"), base).href, rank: svg ? 1000 : size || (rel.includes("apple-touch") ? 180 : 16) }); } catch { /* not an address */ }
  }
  return [...new Set(found.filter((f) => /^https?:/.test(f.url) && f.rank >= MIN_SOURCE).sort((a, b) => b.rank - a.rank).map((f) => f.url))].slice(0, 4);
}

/** `sharp` without the bundler seeing it: the website never makes logos, and must not carry its 20 MB. */
async function loadSharp() {
  const name = "sharp";
  return (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ name)).default as typeof import("sharp").default;
}

/** Draws a vector in a process of its own: sharp can't stop a drawing once begun, and a small file can ask for hours of work. */
function drawVector(source: Uint8Array): Promise<Buffer | null> {
  const script = `const sharp = require("sharp"), parts = [];
    process.stdin.on("data", (d) => parts.push(d)).on("end", async () => {
      const input = Buffer.concat(parts), m = await sharp(input).metadata();
      const density = Math.min(2400, Math.max(72, (72 * 640) / Math.max(m.width, m.height)));
      process.stdout.write(await sharp(input, { density }).ensureAlpha().png().toBuffer());
    });`;
  return new Promise((done) => {
    const child = execFile(process.execPath, ["-e", script], { encoding: "buffer", timeout: DRAW_MS, killSignal: "SIGKILL", maxBuffer: 30_000_000 }, (error, out) => done(error || !out.length ? null : out));
    child.stdin?.on("error", () => {});
    child.stdin?.end(source);
  });
}

/** How far two pictures of one size differ, 0 to 255: the mean over the pixels that aren't the same plain ground in both. */
function difference(a: Uint8Array, b: Uint8Array): number {
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > 2) { sum += d; n++; }
  }
  return n < a.length * 0.002 ? 0 : sum / n;
}

/** Whether an RGB picture is made of enlarged pixels: under 35% of its rows and of its columns differ clearly from the one before. */
function inBlocks(px: Uint8Array, w: number, h: number): boolean {
  const differs = (a: number, b: number) => Math.abs(px[a] - px[b]) + Math.abs(px[a + 1] - px[b + 1]) + Math.abs(px[a + 2] - px[b + 2]) > 120;
  let cols = 0, rows = 0;
  for (let x = 1; x < w; x++) for (let y = 0; y < h; y++) if (differs((y * w + x) * 3, (y * w + x - 1) * 3)) { cols++; break; }
  for (let y = 1; y < h; y++) for (let x = 0; x < w; x++) if (differs((y * w + x) * 3, ((y - 1) * w + x) * 3)) { rows++; break; }
  return cols / (w - 1) < 0.35 && rows / (h - 1) < 0.35;
}

/**
 * The picture ready to store, or null when it isn't good enough: too small, a small one enlarged, white on nothing, or a
 * long thin wordmark.
 */
export async function logoPng(source: Uint8Array): Promise<Uint8Array | null> {
  const sharp = await loadSharp(); // outside the try: without it nothing can be said about any logo
  try {
    const svg = /<svg[\s>]/i.test(new TextDecoder().decode(source.slice(0, 4000)));
    // A picture inside a vector says nothing about its sharpness.
    if (svg && (source.byteLength > 1_000_000 || /<(?:image|foreignObject)\b/i.test(new TextDecoder().decode(source)))) return null;
    const input = svg ? await drawVector(source) : Buffer.from(source);
    if (!input) return null;
    const meta = await sharp(input, { limitInputPixels: 40_000_000 }).metadata();
    const longer = Math.max(meta.width ?? 0, meta.height ?? 0);
    if (!longer || (!svg && longer < MIN_SOURCE)) return null;
    const flat = await sharp(input, { limitInputPixels: 40_000_000 }).timeout({ seconds: 10 }).ensureAlpha().png().toBuffer({ resolveWithObject: true });
    // An empty margin is cut away; a coloured ground is part of the logo (WFP's blue square) and stays.
    const [r, g, b, a] = await sharp(flat.data).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    const emptyMargin = a < 30 || Math.min(r, g, b) > 240;
    const trim = (x: Buffer) => sharp(x).trim({ threshold: 12 }).png().toBuffer({ resolveWithObject: true });
    const cut = emptyMargin ? await trim(flat.data) : flat;
    const [w, h] = [cut.info.width, cut.info.height];
    // Cut to its edges it must still be sharp, and not so wide or tall that it would be a line in a square tile.
    if (Math.max(w, h) < MIN_SOURCE * 0.8 || Math.max(w, h) / Math.min(w, h) > 3.2) return null;
    if (!svg) {
      // A 16 or 32 pixel icon enlarged to 180 passes every size check. Enlarged smoothly, it is the same picture when
      // shrunk to 40 pixels and enlarged again; enlarged in blocks, most of its rows and columns repeat the one before.
      const raw = async (x: import("sharp").Sharp) => new Uint8Array(await x.flatten({ background: "#fff" }).removeAlpha().raw().toBuffer());
      const full = await raw(sharp(cut.data));
      const small = await sharp(cut.data).resize(Math.max(1, Math.round((w * 40) / Math.max(w, h))), Math.max(1, Math.round((h * 40) / Math.max(w, h))), { fit: "fill" }).png().toBuffer();
      if (difference(full, await raw(sharp(small).resize(w, h, { fit: "fill", kernel: "cubic" }))) < SOFT || inBlocks(full, w, h)) return null;
    }
    const { data } = await sharp(cut.data).resize(48, 48, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
    let seen = 0, white = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 60) { seen++; if (Math.min(data[i], data[i + 1], data[i + 2]) > 225) white++; }
    // Drawn for a dark page (white on nothing): invisible on the white tile. Or an empty picture.
    if (!seen || white / seen > 0.97) return null;
    return new Uint8Array(await sharp(cut.data).resize(STORED, STORED, { fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 9, palette: true, quality: 95 }).toBuffer());
  } catch {
    return null;
  }
}

/**
 * The best logo on an employer's website, else at Google's icon service. No logo with `asked: true`: there is none good
 * enough; with `asked: false`: the site or a picture couldn't be reached, so try again later. `refuse`: hosts whose emblem
 * must never be used, wherever a page or picture leads.
 */
export async function findLogo(website: string, deadline: number, refuse: (host: string) => boolean = () => false): Promise<{ logo: Uint8Array | null; asked: boolean }> {
  const host = website.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const candidates: string[] = [];
  let asked = false;
  for (const base of [`https://www.${host.replace(/^www\./, "")}/`, `https://${host}/`]) {
    const left = deadline - Date.now();
    if (left < 500) return { logo: null, asked: false };
    const page = await get(base, Math.min(8000, left), 4_000_000, refuse);
    if (page.refused) return { logo: null, asked: true };
    if (!page.body) continue;
    asked = true;
    candidates.push(...iconLinks(new TextDecoder().decode(page.body), page.url), new URL("/apple-touch-icon.png", page.url).href);
    break;
  }
  candidates.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
  for (const url of new Set(candidates)) {
    const left = deadline - Date.now();
    if (left < 500) return { logo: null, asked: false };
    const got = await get(url, Math.min(8000, left), 3_000_000, refuse);
    if (got.refused) return { logo: null, asked: true };
    if (!got.ok) asked = false;
    const logo = got.body ? await logoPng(got.body) : null;
    if (logo) return { logo, asked: true };
  }
  return { logo: null, asked };
}
