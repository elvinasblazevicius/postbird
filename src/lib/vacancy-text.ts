/**
 * The employer's own vacancy text, made ready to show on the vacancy's page (jobs.page_html, migration 071): only
 * paragraphs, headings, lists, bold and links, whatever the source page was built with, without its buttons, menus and
 * "similar jobs". Used by the import (src/lib/feeds/enrich.ts). Pure, so it is unit-tested.
 */
import sanitizeHtml from "sanitize-html";
import { decodeEntities } from "@/lib/text";

/** Shown at most (characters of HTML): longer than nearly every vacancy; cut only between two paragraphs. */
export const PAGE_HTML_MAX = 60_000;

/** A line that is a button or a menu item of the source page, not part of the vacancy. */
const PAGE_FURNITURE = /^(?:apply(?: now| online| here| for (?:this|the) (?:job|position|vacancy|role))?|share(?: (?:this|on).{0,30})?|print(?: (?:job|page|vacancy|preview))?|save(?: (?:this )?job)?|back(?: to .{0,40})?|go back|e-?mail(?: (?:this )?job)?|facebook|twitter|x|linkedin|whatsapp|copy link|log ?in|sign ?in|register|create (?:an )?account|skip to .{0,30}|home|menu|search(?: jobs)?|close|next|previous|view (?:all|more).{0,30}|refer a friend|job alerts?|get notified.{0,40}|follow us|loading\.*|undefined|null|n\/a|×|\W*)$/i;
/** From this heading on the source page is no longer about this vacancy. */
const END_OF_VACANCY = /^(?:similar|related|other|more|recommended|latest|recently viewed|you may also (?:like|be interested in))\b.{0,20}\b(?:jobs|vacanc(?:y|ies)|positions|opportunities|openings|roles)\W*$|^(?:cookie (?:settings|policy|preferences)|share this (?:job|vacancy|page)|join our talent (?:community|network|pool))\W*$/i;

const BLOCKS = ["p", "br", "div", "section", "article", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "td", "th", "dl", "dt", "dd", "blockquote", "hr", "pre"];
type Block = { kind: "p" | "h" | "li"; html: string; text: string };

const squash = (s: string) => s.replace(/[\s\u00a0\u200b\ufeff]+/g, " ").trim();
const plain = (html: string) => squash(decodeEntities(html.replace(/<[^>]*>/g, "")));

/** The page's blocks in reading order, each with well-formed inline HTML (bold and links closed inside their own block). */
function blocksOf(html: string): Block[] {
  const clean = sanitizeHtml(html, {
    allowedTags: [...BLOCKS, "strong", "b", "a"],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
  });
  const out: Block[] = [];
  let buf = "", kind: Block["kind"] = "p", bold = false, link: string | null = null, cell = false;
  const open = () => (bold ? "<strong>" : "") + (link ?? "");
  const close = () => (link ? "</a>" : "") + (bold ? "</strong>" : "");
  const flush = () => {
    const done = (buf + close()).replace(/<a [^>]*>\s*<\/a>/g, " ").replace(/<strong>\s*<\/strong>/g, " ").replace(/[\s\u00a0\u200b\ufeff]+/g, " ").trim();
    const text = plain(done);
    if (text) {
      // A bullet typed as a character ("• Lead the team", "- Draft reports") is a list item.
      const typed = /^[•·▪●◦‣*–-]\s+(?=\S)/.exec(text) && text.length > 3;
      const item = typed ? done.replace(/^((?:<[^>]+>)*)\s*[•·▪●◦‣*–-]\s+/, "$1") : done;
      // A short line in bold and nothing else is a heading in all but name.
      const boldLine = /^<strong>(?:(?!<\/?strong>).)*<\/strong>:?$/.test(done) && text.length <= 90 && !/[.;,]$/.test(text);
      const k = typed ? "li" : kind === "p" && boldLine ? "h" : kind;
      out.push({ kind: k, html: k === "h" ? item.replace(/<\/?strong>/g, "") : item, text: typed ? plain(item) : text });
    }
    buf = open();
  };
  for (const [tok] of clean.matchAll(/<[^>]+>|[^<]+/g)) {
    const tag = /^<(\/?)([a-z0-9]+)/i.exec(tok);
    if (!tag) { buf += tok; continue; }
    const end = tag[1] === "/", name = tag[2].toLowerCase();
    if (name === "strong" || name === "b") {
      if (link) continue; // bold inside a link: the link is enough
      if (!end && !bold) { bold = true; buf += "<strong>"; } else if (end && bold) { buf += "</strong>"; bold = false; }
    } else if (name === "a") {
      const href = /href="([^"]*)"/.exec(tok)?.[1];
      // Links that lead somewhere from here too (not "#note" or the source site's own "/search").
      if (!end && !link && href && /^(?:https?:|mailto:)/i.test(href) && !/email-protection/.test(href)) { link = `<a href="${href}" rel="nofollow noopener noreferrer" target="_blank">`; buf += link; }
      else if (end && link) { buf += "</a>"; link = null; }
    } else if (name === "td" || name === "th") {
      // A table row reads as one line: "Grade: P-3".
      if (!end && cell) buf += " ";
      cell = end;
    } else {
      flush();
      if (name === "tr") cell = false;
      if (name === "li") kind = end ? "p" : "li";
      else if (/^h[1-6]$/.test(name)) kind = end ? "p" : "h";
      else if (["p", "div"].includes(name) && kind === "li") { /* a paragraph inside a list item stays part of the list */ }
      else if (["ul", "ol", "table", "section", "article"].includes(name)) kind = "p";
    }
  }
  flush();
  return out;
}

/**
 * The part of a web page its own markup calls the job's description (schema.org microdata, or the class SAP's career
 * sites use): the vacancy's text without anything around it. Null when the page marks none.
 */
export function markedDescription(html: string): string | null {
  const m = /<(div|span|section|article)\b[^>]*(?:itemprop=["']description["']|class=["'](?:[^"']*\s)?jobdescription(?:\s[^"']*)?["'])[^>]*>/i.exec(html);
  if (!m) return null;
  const from = m.index + m[0].length;
  const tags = new RegExp(`<(/?)${m[1]}\\b[^>]*>`, "gi");
  tags.lastIndex = from;
  for (let depth = 1, t = tags.exec(html); t; t = tags.exec(html)) {
    depth += t[1] ? -1 : 1;
    if (!depth) return html.slice(from, t.index);
  }
  return null;
}

const words = (s: string) => new Set(s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/\p{L}{4,}/gu) ?? []);

/** Whether a page's text is about this vacancy (a sign-in page, a cookie notice or a list of jobs isn't): it names half of the title's words. */
function isAbout(text: string, title: string): boolean {
  const t = [...words(title)];
  if (!t.length) return true;
  const have = words(text);
  return t.filter((w) => have.has(w)).length >= Math.ceil(t.length / 2);
}

/**
 * The vacancy's text as HTML to show, or null when the page doesn't give one worth showing: under 400 characters,
 * or not about this vacancy. `trusted`: it came from the recruitment system's own description field, so it is.
 */
export function vacancyHtml(html: string | null | undefined, title: string, trusted = false): string | null {
  if (!html) return null;
  const same = plain(title).toLowerCase();
  const blocks: Block[] = [];
  let all = blocksOf(html);
  if (!trusted) {
    // A whole web page: no cookie notices, no lines that are only a link (menus), and nothing before the first real
    // paragraph (labels the page's facts already say) but the heading over it.
    all = all.filter((b) => !/\bcookies?\b/i.test(b.text) && !/^<a [^>]*>[^<]*<\/a>$/.test(b.html));
    const first = all.findIndex((b) => b.kind !== "h" && b.text.split(" ").length >= 20 && /[.:!?;]\W*$/.test(b.text));
    if (first < 0) return null;
    all = all.slice(first > 0 && all[first - 1].kind === "h" ? first - 1 : first);
    // Nor what follows the last sentence: "Apply Apply Later", "LinkedIn Facebook".
    while (all.length && all.at(-1)!.text.split(" ").length < 6 && all.at(-1)!.kind !== "li") all.pop();
  }
  for (const b of all) {
    if (b.kind !== "li" && END_OF_VACANCY.test(b.text) && blocks.length > 5) break;
    if (PAGE_FURNITURE.test(b.text)) continue;
    // The page's own title (it is above already), and a line said twice in a row.
    if (blocks.length < 3 && b.text.toLowerCase() === same) continue;
    if (blocks.at(-1)?.text === b.text) continue;
    blocks.push(b);
  }
  // A heading with nothing under it.
  while (blocks.at(-1)?.kind === "h") blocks.pop();
  const text = blocks.map((b) => b.text).join(" ");
  if (text.length < 400 || (!trusted && !isAbout(text, title))) return null;
  let out = "", list = false;
  for (const b of blocks) {
    if (out.length + b.html.length > PAGE_HTML_MAX) break;
    if (b.kind === "li" && !list) { out += "<ul>"; list = true; }
    if (b.kind !== "li" && list) { out += "</ul>"; list = false; }
    out += b.kind === "li" ? `<li>${b.html}</li>` : b.kind === "h" ? `<h3>${b.html}</h3>` : `<p>${b.html}</p>`;
  }
  return out + (list ? "</ul>" : "");
}

/**
 * What the vacancy's page shows: the employer's own text when it is the fuller one, else what the feed gave.
 * `full` false: only a summary, so the page says where the rest is.
 */
export function shownDescription(job: { description_html: string | null; page_html?: string | null; summary: string | null }): { html: string | null; full: boolean } {
  const feed = plain((job.description_html ?? "").replace(/<[^>]+>/g, " $& ")).length;
  const page = plain((job.page_html ?? "").replace(/<[^>]+>/g, " $& ")).length;
  if (job.page_html && page > feed * 1.15) return { html: job.page_html, full: true };
  // A feed's teaser is a few sentences, or ends in "…".
  const cut = /(?:…|\.\.\.|\[…\])\s*$/.test(plain(job.description_html ?? ""));
  return { html: job.description_html, full: feed >= 1200 && !cut };
}
