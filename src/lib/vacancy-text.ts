/**
 * The employer's own vacancy text, made ready to show on the vacancy's page (jobs.page_html, migration 071): only
 * paragraphs, headings, lists, bold and links, whatever the source page was built with, without its buttons, menus and
 * "similar jobs". Used by the import (src/lib/feeds/enrich.ts). Pure, so it is unit-tested.
 */
import sanitizeHtml from "sanitize-html";
import { decodeEntities } from "@/lib/text";

/** Shown at most (characters of HTML): longer than nearly every vacancy; cut only between two paragraphs. */
export const PAGE_HTML_MAX = 60_000;

/** A line without a letter or a digit in any script, or a value a broken page left. */
const EMPTY_LINE = /^(?:undefined|null|n\/a|[^\p{L}\p{N}]*)$/iu;
/** Of a whole web page: a line that is a button or a menu item, not part of the vacancy. The whole line, so "Share this knowledge with field teams" stays. */
const PAGE_FURNITURE = /^(?:(?:apply|now|later|online|share|print|save|e-?mail|facebook|twitter|x|linkedin|whatsapp|instagram|telegram|copy link|log ?in|sign ?in|register|home|menu|search|close|next|previous)[\s|,/·•×←→]*)+$|^(?:apply (?:here|for (?:this|the) (?:job|position|vacancy|role))|(?:share|print|save|e-?mail) (?:this )?(?:job|page|vacancy|position|posting)|(?:back|return|go back) to (?:the )?(?:top|search(?: results)?|results|list(?:ing)?|(?:all |current )?(?:jobs|vacancies|openings|positions)|careers?(?: page| site)?|home(?:page)?)|go back|skip to (?:main )?content|create (?:an |a )?(?:job )?(?:account|alert)|search jobs|view (?:all|more) (?:jobs|vacancies|openings)|refer a friend|job alerts?|follow us(?: on)?|loading)[\s.…←→×]*$/i;
/** A heading from which a web page is no longer about this vacancy. */
const END_OF_VACANCY = /^(?:(?:similar|related|recommended|latest|more|other|recently viewed)(?: open)? (?:jobs|vacancies|openings|job opportunities)|you may also (?:like|be interested in)|share this (?:job|vacancy|page)|join our talent (?:community|network|pool)|cookie (?:settings|policy|preferences))\W*$/i;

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
  // (Tags are read up to the next "<" or ">", 1,000 characters at most, so a broken page can't take minutes.)
  const mark = /schema\.org\/JobPosting/i.test(html) ? "itemprop=[\"']description[\"']|" : "";
  const m = new RegExp(`<(div|span|section|article)\\b[^<>]{0,500}?(?:${mark}class=["'](?:[^"'<>]{0,200}\\s)?jobdescription(?:\\s[^"'<>]{0,200})?["'])[^<>]{0,500}>`, "i").exec(html);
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

const letters = (s: string) => s.normalize("NFD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Whether one short line names this vacancy: it holds two thirds of the title's longer words. A sign-in page, a
 * "Work with us" page or a list of jobs may use the same words here and there, but has no such line.
 */
function names(line: string, title: string): boolean {
  if (line.length > 300) return false;
  const t = [...words(title)];
  if (!t.length) return letters(line).includes(letters(title));
  const have = words(line);
  return t.filter((w) => have.has(w)).length >= Math.ceil((t.length * 2) / 3);
}

/** The source as HTML: some records carry their HTML escaped ("&lt;p&gt;"), some plain text with line breaks. */
function asHtml(source: string): string {
  let s = source;
  if (!/<[a-z][^<>]*>/i.test(s) && /&lt;\/?[a-z]/i.test(s)) s = decodeEntities(s);
  return /<[a-z][^<>]*>/i.test(s) ? s : s.replace(/\r?\n/g, "<br>");
}

/**
 * The vacancy's text as HTML to show, or null when the page doesn't give one worth showing: under 400 characters, or
 * a page that isn't this vacancy's. `trusted`: it came from the recruitment system's own description field, so it is,
 * and all of it is shown. `pageTitle`: a web page's <title>.
 */
export function vacancyHtml(source: string | null | undefined, title: string, trusted = false, pageTitle?: string | null): string | null {
  if (!source) return null;
  const same = letters(plain(title));
  let all = blocksOf(asHtml(source)).filter((b) => !EMPTY_LINE.test(b.text));
  if (!trusted) {
    if (!names(plain(pageTitle ?? ""), title) && !all.some((b) => names(b.text, title))) return null;
    const titled = all.findIndex((b) => b.text.length < title.length * 2.5 && letters(b.text).includes(same));
    const cookies = (b: Block) => /\bcookies?\b/i.test(b.text);
    const linkOnly = (b: Block) => /^<a [^>]*>[^<]*<\/a>$/.test(b.html);
    all = all.map((b, i) => ({ ...b, at: i })).filter((b) => !cookies(b) && !linkOnly(b) && !PAGE_FURNITURE.test(b.text));
    const end = all.findIndex((b, i) => i > 5 && b.kind === "h" && END_OF_VACANCY.test(b.text));
    if (end > 0) all = all.slice(0, end);
    // It starts at the first real paragraph (with the heading over it), or at an earlier heading that comes after the
    // vacancy's name or stands over a list: before that are menus and labels the page's facts already say.
    const prose = all.findIndex((b) => b.kind !== "h" && b.text.split(" ").length >= 20 && /[.:!?;؟。]["”’)\]]*$/.test(b.text));
    const headed = all.findIndex((b, i) => b.kind === "h" && ((titled >= 0 && (b as Block & { at: number }).at > titled) || (all[i + 1]?.kind === "li" && all[i + 1].text.split(" ").length >= 3)));
    const starts = [prose > 0 && all[prose - 1].kind === "h" ? prose - 1 : prose, headed].filter((i) => i >= 0);
    if (!starts.length) return null;
    all = all.slice(Math.min(...starts));
  }
  const blocks: Block[] = [];
  for (const b of all) {
    // The page's own title (it is above already), and a line said twice in a row.
    if ((blocks.length < 3 && letters(b.text) === same) || blocks.at(-1)?.text === b.text) continue;
    blocks.push(b);
  }
  // A heading with nothing under it.
  while (blocks.at(-1)?.kind === "h") blocks.pop();
  if (blocks.reduce((n, b) => n + b.text.length + 1, 0) < 400) return null;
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
  // The employer's page was read and says no more than this: it is the whole text, however short.
  if (page) return { html: job.description_html, full: true };
  // A feed's teaser is a few sentences, or ends in "…".
  const cut = /(?:…|\.\.\.|\[…\])\s*$/.test(plain(job.description_html ?? ""));
  return { html: job.description_html, full: feed >= 1200 && !cut };
}
