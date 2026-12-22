/**
 * An employer's logo as a sharp picture for the cards' tile, or none: only good sources count (a vector, or at least
 * MIN_SOURCE pixels on its longer side), looked for on the employer's own website first, then at Google's icon service.
 * A blurry or tiny icon is worse than the initials. Run by the import only (it needs `sharp`, which is deliberately
 * not bundled into the website: see loadSharp).
 */
/** Smallest source accepted: the tile shows about 36 to 40 CSS pixels, so twice that on a sharp screen, with room. */
export const MIN_SOURCE = 96;
/** Every logo is stored at this size (longer side), cut to its own edges, so all fill their tiles alike. */
export const STORED = 160;

/** Below this difference from its own 40-pixel version, a picture has no more detail than that. */
const SOFT = 17;

const UA = "Mozilla/5.0 (compatible; 193FlagsBot/1.0; +https://193flags.com/about)";

/** Set by hand in src/config/organizations.ts. `start`: only the symbol a very wide logo begins with. */
export type ChosenLogo = { url: string; start?: boolean };

/** `ok` false: the site couldn't be asked (busy, unreachable), which says nothing about its logo. */
type Got = { ok: boolean; body: Uint8Array | null; url: string };

async function get(url: string, timeoutMs: number, maxBytes: number): Promise<Got> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "follow", headers: { "user-agent": UA, accept: "*/*" } });
    if (!res.ok) { await res.body?.cancel().catch(() => {}); return { ok: res.status !== 429 && res.status < 500, body: null, url: res.url || url }; }
    const body = new Uint8Array(await res.arrayBuffer());
    return { ok: true, body: body.byteLength <= maxBytes ? body : null, url: res.url || url };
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

/** How far two pictures of one size differ, 0 to 255: the mean over the pixels that aren't the same plain ground in both. */
function difference(a: Uint8Array, b: Uint8Array): number {
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > 2) { sum += d; n++; }
  }
  return n < a.length * 0.002 ? 0 : sum / n;
}

/** How wide the symbol at the start of a wide logo is: up to the first gap after it. Null when none comes in time (the name is joined to it). */
async function symbolWidth(png: Buffer, w: number, h: number): Promise<number | null> {
  const sharp = await loadSharp();
  const px = await sharp(png).flatten({ background: "#fff" }).removeAlpha().raw().toBuffer();
  const gap = Math.max(2, Math.round(h * 0.03));
  for (let x = Math.round(h * 0.5), empty = 0; x < Math.min(w, h * 1.5); x++) {
    let blank = true;
    for (let y = 0; y < h && blank; y++) { const i = (y * w + x) * 3; blank = Math.min(px[i], px[i + 1], px[i + 2]) > 235; }
    empty = blank ? empty + 1 : 0;
    if (empty >= gap) return x - gap + 1;
  }
  return null;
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
 * long thin wordmark. `start`: only the symbol a wide logo begins with (as much as the logo is high).
 */
export async function logoPng(source: Uint8Array, start = false): Promise<Uint8Array | null> {
  try {
    const sharp = await loadSharp();
    const svg = /<svg[\s>]/i.test(new TextDecoder().decode(source.slice(0, 4000)));
    const input = Buffer.from(source);
    const meta = await sharp(input, { limitInputPixels: 40_000_000 }).metadata();
    const longer = Math.max(meta.width ?? 0, meta.height ?? 0);
    if (!longer || (!svg && longer < MIN_SOURCE)) return null;
    // A vector is drawn large enough for its cut-out part to stay sharp.
    const drawn = svg ? sharp(input, { density: Math.min(2400, Math.max(72, (72 * 640) / longer)) }) : sharp(input);
    const flat = await drawn.ensureAlpha().png().toBuffer({ resolveWithObject: true });
    // An empty margin is cut away; a coloured ground is part of the logo (WFP's blue square) and stays.
    const [r, g, b, a] = await sharp(flat.data).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    const emptyMargin = a < 30 || Math.min(r, g, b) > 240;
    const trim = (x: Buffer) => sharp(x).trim({ threshold: 12 }).png().toBuffer({ resolveWithObject: true });
    let cut = emptyMargin ? await trim(flat.data) : flat;
    if (start && cut.info.width > cut.info.height) {
      const width = emptyMargin ? await symbolWidth(cut.data, cut.info.width, cut.info.height) : cut.info.height;
      if (!width) return null;
      cut = await sharp(cut.data).extract({ left: 0, top: 0, width, height: cut.info.height }).png().toBuffer({ resolveWithObject: true });
      if (emptyMargin) cut = await trim(cut.data);
    }
    const [w, h] = [cut.info.width, cut.info.height];
    // Cut to its edges it must still be sharp, and not so wide or tall that it would be a line in a square tile.
    if (Math.max(w, h) < MIN_SOURCE * 0.7 || Math.max(w, h) / Math.min(w, h) > 3.2) return null;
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
 * The best logo for an employer. `chosen`: an address set by hand (src/config/organizations.ts), for employers whose
 * site has no good icon. `found: false` with `asked: true`: there is none good enough; `asked: false`: try again later.
 */
export async function findLogo(website: string, chosen: ChosenLogo | undefined, deadline: number): Promise<{ logo: Uint8Array | null; asked: boolean }> {
  let asked = true;
  const take = async (url: string, start = false): Promise<Uint8Array | null> => {
    const left = deadline - Date.now();
    if (left < 500) { asked = false; return null; }
    const got = await get(url, Math.min(8000, left), 3_000_000);
    if (!got.ok) asked = false;
    return got.body ? logoPng(got.body, start) : null;
  };
  if (chosen) {
    const logo = await take(chosen.url, chosen.start);
    if (logo) return { logo, asked: true };
  }
  const host = website.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const candidates: string[] = [];
  for (const base of [`https://www.${host.replace(/^www\./, "")}/`, `https://${host}/`]) {
    const left = deadline - Date.now();
    if (left < 500) return { logo: null, asked: false };
    const page = await get(base, Math.min(8000, left), 4_000_000);
    if (!page.body) continue;
    candidates.push(...iconLinks(new TextDecoder().decode(page.body), page.url), new URL("/apple-touch-icon.png", page.url).href);
    break;
  }
  candidates.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
  for (const url of new Set(candidates)) {
    const logo = await take(url);
    if (logo) return { logo, asked: true };
  }
  return { logo: null, asked };
}
