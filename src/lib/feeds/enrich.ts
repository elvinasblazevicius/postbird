/**
 * The vacancy-page step of the scheduled import: for open jobs whose employer page hasn't been
 * read yet (or is due a retry), read it once and fill in the facts the feed left out
 * (src/lib/feeds/vacancy-page.ts). Polite by design: robots.txt is obeyed for our name or "*",
 * job boards and PDFs are never fetched, one request per website at a time with a pause between
 * them, a named user agent, a time budget and a per-run cap (IMPORT_SETTINGS.vacancyPages).
 * Only empty fields are filled; the page's own facts are also stored (page_*) so later
 * re-imports keep them (withPageFacts in sync.ts). A closing date found here that has passed is
 * closed by the import's expiry step, which runs right after.
 */
import { IMPORT_SETTINGS } from "@/config/import";
import { sql } from "@/lib/db";
import { hostOf, isListingSite } from "./url";
import { parseRobots, robotsAllows, type RobotsRules } from "./robots";
import { looksBuiltByScript, openRenderer } from "./rendered-page";
import { askDeepSeek, checkFacts } from "./ai-extract";
import { knownOrgByName, toOrgRef } from "./extract";
import { countryByCode } from "@/config/countries";
import { htmlToText } from "@/lib/text";
import { saysNationalsOnly } from "@/lib/local-only";
import { EMPTY_FACTS, factsFromPage, factsFromSystem, hasFacts, mainContentHtml, pageSaysClosed, plausibleDeadline, systemApiUrl, systemSaysClosed, type PageFacts } from "./vacancy-page";
import { closingAfterPublished } from "./dates";
import { tidiedPlace } from "./extract";

const S = IMPORT_SETTINGS.vacancyPages;

export type EnrichResult = {
  checked: number; withFacts: number; nothing: number; blocked: number; errors: number; skipped: number;
  /** Listings not asked because their website refused us (written as failed readings, not counted in `checked`). */
  refused: number;
  /** Unreachable pages by website and reason ("jobs.example.org: HTTP 403"), for the run summary. */
  errorsBy?: Record<string, number>;
  /** Pages built in the browser that were read with a headless browser (of them, how many gave facts). */
  rendered: number; renderedWithFacts: number;
  /** Pages the AI read for details the rules missed; values it filled; its token use. */
  ai: { asked: number; filled: number; rejected: number; tokensIn: number; tokensOut: number; why: Record<string, number> };
  filled: { deadline: number; place: number; jobType: number; grade: number; experience: number; languages: number };
  via: Record<string, number>;
};

export type DueJob = {
  id: number; title: string; apply_url: string; apply_host: string;
  deadline: string | null; country_code: string | null; location_text: string | null; job_type: string | null;
  grade: string | null; min_experience_years: number | null; languages: string[] | null; page_attempts: number;
  description_html: string | null; ai_checked_at: Date | null; organization_id: number | null;
  /** The latest calendar day the vacancy may have been published on (SINCE): no closing date on or before it is believed. */
  since?: string | null;
};

class BlockedByRobots extends Error {}
class NotReadable extends Error {}
/** The website refused an earlier request (in this run, or a "not before" time a later run honours): it is not asked again for now. */
class HostRefused extends Error {}

/**
 * Pauses, changed only by the tests (which run the real steps against a stubbed fetch): between two
 * requests to one website, and before the second try of a robots.txt that could not be read.
 */
export const _timing: { perHostDelayMs: number; robotsRetryMs: number } = { perHostDelayMs: S.perHostDelayMs, robotsRetryMs: 3000 };
const pause = (ms: number) => (ms > 0 ? new Promise((res) => setTimeout(res, ms)) : Promise.resolve());

/**
 * Recruitment services that serve many employers on one hostname, and where the address names the
 * employer: a refusal there is kept for that employer only (`refusalKey`), so one employer's 403 does
 * not stop every other employer on the same service.
 *  - `path`: the employer is the first path part after the given prefix (api.smartrecruiters.com/v1/companies/OECD/…,
 *    jobs.smartrecruiters.com/OECD/…, wd3.myworkdaysite.com/recruiting/wfp/…, wd3.myworkdaysite.com/wday/cxs/wfp/…);
 *  - `query`: the employer is a query value (careerN.successfactors.com/career?company=…).
 * Services that give each employer its own hostname (unhcr.wd3.myworkdayjobs.com, *.taleo.net,
 * *.oraclecloud.com, *.jobs2web.com) need nothing: their hostname already names the employer.
 */
const SHARED_HOSTS: { host: RegExp; path?: RegExp; query?: string }[] = [
  { host: /^api\.smartrecruiters\.com$/i, path: /^\/v\d+\/companies\/([^/?#]+)/i },
  { host: /^(?:jobs|careers)\.smartrecruiters\.com$/i, path: /^\/([^/?#]+)/ },
  { host: /^wd\d+\.myworkdaysite\.com$/i, path: /^\/(?:[a-z]{2}-[A-Z]{2}\/)?(?:recruiting|wday\/cxs)\/([^/?#]+)/i },
  { host: /^(?:career\d*|performancemanager\d*|hcm\d*)\.(?:successfactors|sapsf)\.(?:com|eu)$/i, query: "company" },
  { host: /^(?:apply\.workable\.com|jobs\.jobvite\.com|(?:job-)?boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|jobs\.eu\.lever\.co)$/i, path: /^\/([^/?#]+)/ },
];

/**
 * What a refusal is kept under: the hostname, or on a recruitment service shared by many employers
 * (SHARED_HOSTS) the hostname and the employer ("api.smartrecruiters.com/oecd"). robots.txt belongs
 * to the whole hostname, so a refusal of robots.txt is kept under the hostname alone.
 */
export function refusalKey(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return ""; }
  const host = u.host.toLowerCase();
  if (u.pathname === "/robots.txt") return host;
  const rule = SHARED_HOSTS.find((r) => r.host.test(u.hostname));
  if (!rule) return host;
  let tenant: string | null | undefined = null;
  if (rule.path) tenant = u.pathname.match(rule.path)?.[1];
  else if (rule.query) tenant = [...u.searchParams.entries()].find(([k]) => k.toLowerCase() === rule.query)?.[1];
  // No employer in the address: kept under the hostname (stricter, never looser).
  if (!tenant) return host;
  try { tenant = decodeURIComponent(tenant); } catch { /* as written */ }
  return `${host}/${tenant.toLowerCase()}`;
}

/** The keys an address is refused under: its own, and its hostname's (a refused robots.txt stops the whole hostname). */
function keysOf(url: string): string[] {
  const k = refusalKey(url);
  if (!k) return [];
  const host = k.split("/")[0];
  return k === host ? [k] : [k, host];
}

/**
 * Websites (or one employer on a shared recruitment service, see refusalKey) that refused a request
 * ("403", "429", a bot check), with why. Nothing more is asked of them: not in this run, and not by a
 * later run before the time they are left alone until (`notBefore`, kept in the settings table).
 */
const refused = new Map<string, string>();
/** Keys kept in the settings table ("refused:<key>"), whether or not their time has passed: a normal answer removes them. */
const stored = new Set<string>();
/** Only a real run (enrich, recheck) keeps refusals in the database; the unit tests call the readers without one. */
let keepInDatabase = false;
/** The settings-table key of a refusal. */
const SETTING = (key: string) => `refused:${key}`;
/** The shortest time a refusing website is left alone, whatever it says (the retry time of a page that failed). */
const MIN_WAIT_MS = IMPORT_SETTINGS.vacancyPages.retryErrorHours * 3600_000;

/** For the tests and the start of each run: forgets this run's refusals (the stored ones are loaded again by startRun). */
export function forgetRefusals(): void { refused.clear(); robotsWhy.clear(); stored.clear(); keepInDatabase = false; }
export function refusedHosts(): ReadonlyMap<string, string> { return refused; }
/** Is any address this one would use refused? */
export function isRefusedUrl(url: string): boolean { return keysOf(url).some((k) => refused.has(k)); }
function refusalOfUrl(url: string): string | undefined { for (const k of keysOf(url)) if (refused.has(k)) return refused.get(k); return undefined; }

/**
 * The start of a run: this run's refusals forgotten, and the ones an earlier run kept whose time has
 * not passed loaded, so those websites are not asked again yet. Exported for the database tests.
 */
export async function startRun(): Promise<void> {
  forgetRefusals();
  keepInDatabase = true;
  // Refusals of websites not asked for a month (no listing there any more) are forgotten.
  await sql`delete from settings where key like 'refused:%' and updated_at < now() - interval '30 days'`;
  const rows = await sql<{ key: string; value: string }[]>`select key, value from settings where key like 'refused:%'`;
  for (const r of rows) {
    const key = r.key.slice("refused:".length);
    stored.add(key);
    try {
      const v = JSON.parse(r.value) as { until?: string; why?: string };
      if (v.until && Date.parse(v.until) > Date.now()) refused.set(key, `${v.why ?? "refused"}, left alone until ${v.until.slice(0, 16).replace("T", " ")} UTC`);
    } catch { /* an unreadable entry is replaced by the next answer */ }
  }
}

/** Seconds a Retry-After header asks for (a number of seconds or an HTTP date), or null. */
export function retryAfterSeconds(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const secs = /^\s*\d+\s*$/.test(value) ? Number(value) : Math.round((Date.parse(value) - now) / 1000);
  return Number.isFinite(secs) && secs > 0 ? secs : null;
}

/** "Retry-After: 120" or an HTTP date, as words for the run summary ("retry after 120 s"). */
export function retryAfterOf(value: string | null, now = Date.now()): string | null {
  const secs = retryAfterSeconds(value, now);
  return secs ? `retry after ${secs} s` : null;
}

/** Does this answer refuse us? 403 and 429 always; a "try later" (503) only when it names a wait. */
export function refusalOf(status: number, retryAfter: string | null): string | null {
  if (status !== 403 && status !== 429 && !(status === 503 && retryAfter)) return null;
  return [`HTTP ${status}`, retryAfterOf(retryAfter)].filter(Boolean).join(", ");
}

/** When a refusing website may be asked again: the wait it names, and never sooner than MIN_WAIT_MS. */
export function notBeforeOf(retryAfter: string | null, now = Date.now()): Date {
  return new Date(now + Math.max(MIN_WAIT_MS, (retryAfterSeconds(retryAfter, now) ?? 0) * 1000));
}

/** Notes a refusal of this address: no further request to it in this run, nor by later runs before its time. */
export async function noteRefusal(url: string, why: string, retryAfter: string | null): Promise<void> {
  const key = refusalKey(url);
  if (!key) return;
  refused.set(key, why);
  if (!keepInDatabase) return;
  const until = notBeforeOf(retryAfter).toISOString();
  try {
    await sql`insert into settings (key, value, updated_at) values (${SETTING(key)}, ${JSON.stringify({ until, why })}, now())
      on conflict (key) do update set value = excluded.value, updated_at = now()`;
    stored.add(key);
  } catch { /* the database being busy never stops the import; the refusal still holds for this run */ }
}

/** An ordinary answer from an address that refused before: its kept refusal is removed. */
async function noteAnswered(url: string): Promise<void> {
  if (!keepInDatabase) return;
  for (const key of keysOf(url)) {
    // A page's answer says nothing of the hostname's robots.txt, and the reverse: only the address's own key.
    if (key !== refusalKey(url) || !stored.has(key)) continue;
    try { await sql`delete from settings where key = ${SETTING(key)}`; stored.delete(key); } catch { /* tried again on the next answer */ }
  }
}
/** The page's HTML is an empty shell filled in by JavaScript. */
class BuiltByScript extends Error {}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) { await res.body?.cancel().catch(() => {}); throw new NotReadable("page too large"); }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new NotReadable("page too large"); }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

async function get(url: string, accept: string): Promise<Response> {
  const earlier = refusalOfUrl(url);
  if (earlier) throw new HostRefused(`refused earlier (${earlier})`);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), S.timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow", headers: { "user-agent": S.userAgent, accept, "accept-language": "en" } });
    const retryAfter = res.headers.get("retry-after");
    const why = refusalOf(res.status, retryAfter);
    if (why) await noteRefusal(url, why, retryAfter);
    else if (res.status < 500) await noteAnswered(url);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The website a job's facts are asked from: its recruitment system's data address when it has one
 * (several employers' Workday links are read from one shared Workday address), else the link's own.
 * Jobs are queued by it, so no website sees two requests at once.
 */
export function contactedHost(applyUrl: string, applyHost: string): string {
  try { return new URL(systemApiUrl(applyUrl)?.api ?? applyUrl).host; } catch { return applyHost; }
}

/**
 * Words of a "checking your browser" page served where robots.txt should be: a wall, left alone.
 * Only the walls' own phrases (not "captcha", which an ordinary app page may load a script for).
 */
const WALL = /checking your browser|verify(?:ing)? (?:that )?you are (?:a )?human|enable javascript and cookies|attention required|just a moment\.\.\./i;

/** Why a host's robots.txt couldn't be read this run (for the run summary). */
const robotsWhy = new Map<string, string>();

/** robots.txt per host for this run: missing or forbidden → no rules; unreachable → not now, try again on a later run. */
export async function robotsFor(host: string, cache: Map<string, RobotsRules>): Promise<RobotsRules> {
  const hit = cache.get(host);
  if (hit) return hit;
  // Two tries a few seconds apart: a busy server's first "try later" isn't its answer. A refusal is.
  let rules = await robotsOnce(host);
  if (rules === "unreachable" && !refused.has(host)) { await pause(_timing.robotsRetryMs); rules = await robotsOnce(host); }
  cache.set(host, rules);
  return rules;
}

async function robotsOnce(host: string): Promise<RobotsRules> {
  let rules: RobotsRules;
  try {
    const res = await get(`https://${host}/robots.txt`, "text/plain");
    // Only "there is no such file" (404, 410) means no rules. Any other refusal or error (403, 429, a bot
    // check, 5xx) is not an answer about robots.txt: the website is left alone for this run.
    if (res.status === 404 || res.status === 410) { await res.body?.cancel().catch(() => {}); rules = "allow-all"; }
    else if (res.ok) {
      const body = await readCapped(res, 500_000);
      // A "checking your browser" wall served as the file: left alone, like any other refusal.
      if (WALL.test(body.slice(0, 5000)) && /^\s*</.test(body)) { rules = "unreachable"; robotsWhy.set(host, "a bot check"); await noteRefusal(`https://${host}/robots.txt`, "a bot check", null); }
      // A site that answers every address with its app page (no robots.txt at all) sets no rules.
      else rules = /^\s*</.test(body) ? "allow-all" : parseRobots(body, S.robotsName);
    } else { await res.body?.cancel().catch(() => {}); rules = "unreachable"; robotsWhy.set(host, `HTTP ${res.status}`); }
  } catch (e) {
    rules = "unreachable";
    robotsWhy.set(host, e instanceof Error ? (e.name === "AbortError" ? "timeout" : `${e.name}${(e as { cause?: { code?: string } }).cause?.code ? ` ${(e as { cause?: { code?: string } }).cause!.code}` : ""}`) : "error");
  }
  return rules;
}

export async function allowed(url: string, cache: Map<string, RobotsRules>): Promise<boolean> {
  const u = new URL(url);
  return robotsAllows(await robotsFor(u.host, cache), u.pathname + u.search);
}

/** Like allowed(), but an unreachable robots.txt is an error to retry later, not the site saying no. */
async function mayRead(url: string, cache: Map<string, RobotsRules>): Promise<boolean> {
  const u = new URL(url);
  const rules = await robotsFor(u.host, cache);
  if (rules === "unreachable") throw new NotReadable(`robots.txt unreachable (${robotsWhy.get(u.host) ?? "?"})`);
  return robotsAllows(rules, u.pathname + u.search);
}

/** Reads one job's facts: a recruitment system's job data when its address shows one, else the page. */
async function readFacts(job: DueJob, cache: Map<string, RobotsRules>): Promise<{ facts: PageFacts | null; html: string | null }> {
  const system = systemApiUrl(job.apply_url);
  // A system's job data when its robots.txt allows it; otherwise (or when it has nothing, or its address
  // refused us) the page itself, which some systems allow while closing their data to robots (SmartRecruiters).
  // On the same address as the data, a refused data address refuses the page too (HostRefused: 'error').
  if (system && !isRefusedUrl(system.api) && (await mayRead(system.api, cache))) {
    const res = await get(system.api, "application/json");
    if (res.ok) {
      const facts = factsFromSystem(system.via, JSON.parse(await readCapped(res, S.maxBytes)));
      if (hasFacts(facts)) return { facts, html: null };
    } else await res.body?.cancel().catch(() => {});
  }
  if (!(await mayRead(job.apply_url, cache))) throw new BlockedByRobots();
  const res = await get(job.apply_url, "text/html,application/xhtml+xml");
  if (!res.ok) throw new NotReadable(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  if (!/html|xml/i.test(type)) { await res.body?.cancel().catch(() => {}); throw new NotReadable("not an HTML page"); }
  // A redirect to a job board (or an expired-vacancy page on one) is not the employer's page.
  if (isListingSite(hostOf(res.url))) { await res.body?.cancel().catch(() => {}); throw new NotReadable("redirected to a job board"); }
  const html = await readCapped(res, S.maxBytes);
  const facts = factsFromPage(job.title, job.apply_url, html);
  if (!hasFacts(facts) && looksBuiltByScript(html)) throw new BuiltByScript();
  return { facts, html };
}

/**
 * Details the rules left empty (closing date, place, contract type, grade), read by the AI from the
 * vacancy's text and kept only when they pass checkFacts (the quote must be in the text). `text` is
 * the employer's page, or the feed's own text when the page can't be read. Once per job
 * (ai_checked_at), at most `S.aiPerRun` jobs per run, and only with DEEPSEEK_API_KEY set. `now`
 * false: not yet (an unreachable page may come back on a later try).
 */
async function withAi(job: DueJob, facts: PageFacts | null, text: string | null, r: EnrichResult, now = true): Promise<PageFacts | null> {
  if (!now || !text || text.length < 300 || !process.env.DEEPSEEK_API_KEY || job.ai_checked_at || r.ai.asked >= S.aiPerRun) return facts;
  const f: PageFacts = facts ?? { ...EMPTY_FACTS, via: "text" };
  const needDate = !job.deadline && !f.deadline;
  const needPlace = !job.country_code && !job.location_text && !f.countryCode && !f.locationText;
  const needType = !job.job_type && !f.jobType;
  const needGrade = !job.grade && !f.grade;
  const needOrg = !job.organization_id;
  if (!needDate && !needPlace && !needType && !needGrade && !needOrg) return facts;
  try {
    const ai = await askDeepSeek(job.title, text);
    if (!ai) return facts;
    await sql`update jobs set ai_checked_at = now() where id = ${job.id}`;
    r.ai.asked++; r.ai.tokensIn += ai.usage.input; r.ai.tokensOut += ai.usage.output;
    // The title counts as part of the text ("Consultant – …" is where the contract type is often said).
    const c = checkFacts(ai.facts, `${job.title}\n${text}`);
    r.ai.rejected += c.rejected.length;
    // "country: quote not on the page" → counted under that reason, without the value.
    for (const why of c.rejected) { const k = why.replace(/"[^"]*"|\d{4}-\d{2}-\d{2}/g, "…"); r.ai.why[k] = (r.ai.why[k] ?? 0) + 1; }
    const out: PageFacts = { ...f };
    // Open only to nationals of the duty-station country, in the page's own words (quote checked).
    if (c.nationalsOnly) await sql`update jobs set local_only = true where id = ${job.id} and local_only is not true`;
    if (needDate && c.deadline) { out.deadline = c.deadline; r.ai.filled++; }
    if (needPlace && c.countryCode) {
      out.countryCode = c.countryCode;
      if (c.city) { out.city = c.city; out.locationText = `${c.city}, ${countryByCode(c.countryCode)?.name ?? c.countryCode}`; }
      r.ai.filled++;
    }
    if (needType && c.contractType) { out.jobType = c.contractType; r.ai.filled++; }
    if (needGrade && c.grade) { out.grade = c.grade; r.ai.filled++; }
    // The employer: one we know, or one the vacancy's own link confirms (its name, run together, is the
    // link's host or recruitment-service account: "Prosper Global" applying on jobs.jobvite.com/prosperglobal).
    // Never a new organization made up from the AI's answer alone.
    const known = needOrg && c.organization ? knownOrgByName(c.organization) : undefined;
    const confirmed = needOrg && !known && c.organization && linkNamesOrg(job.apply_url, c.organization) ? c.organization : null;
    const orgName = known?.name ?? confirmed;
    if (orgName) {
      const ref = toOrgRef(orgName);
      await sql`insert into organizations (slug, name, short_name, org_type, website) values (${ref.slug}, ${ref.name}, ${ref.short}, ${ref.type}, ${ref.website})
        on conflict (slug) do nothing`;
      const set = await sql`
        update jobs set organization_id = o.id, updated_at = now()
          from organizations o
         where jobs.id = ${job.id} and jobs.organization_id is null and o.slug = ${ref.slug}
        returning jobs.id`;
      if (set.length) r.ai.filled++;
    }
    return out;
  } catch {
    return facts; // the AI being down never stops the import
  }
}

/** Does the application link name this organization (host label or recruitment-service account, spaces and punctuation dropped)? */
export function linkNamesOrg(applyUrl: string | null, name: string): boolean {
  if (!applyUrl) return false;
  const squash = (x: string) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
  const n = squash(name.replace(/\s*\([^()]*\)\s*$/, ""));
  if (n.length < 4) return false;
  try {
    const u = new URL(applyUrl);
    const parts = [...u.hostname.toLowerCase().split("."), (u.pathname.split("/")[1] ?? "").toLowerCase()].map(squash).filter((x) => x.length >= 4);
    return parts.some((p) => p === n || p.startsWith(n) || (n.startsWith(p) && p.length >= 6));
  } catch {
    return false;
  }
}

/** The feed's own text for a job whose page can't be read. */
function feedTextOf(job: DueJob): string | null {
  const t = htmlToText(job.description_html ?? "").trim();
  return t.length >= 300 ? t.slice(0, 20_000) : null;
}

/** The page's main text as kept for search and the AI (migration 028): plain text, at most 20,000 characters. */
function pageTextOf(html: string | null): string | null {
  if (!html) return null;
  const t = htmlToText(mainContentHtml(html)).slice(0, 20_000).trim();
  return t.length >= 200 ? t : null;
}

/**
 * Stores what one reading of a vacancy's page gave. The listing's own fields are only filled where
 * empty. The page's copy of the facts (page_*, which later imports fall back on) is added to or
 * corrected, never blanked: a reading that found less than an earlier one (the page was unreachable
 * this time, or the AI had found the value and is not asked twice) keeps what was known.
 * Exported for the database tests.
 */
export async function save(job: DueJob, result: string, facts: PageFacts | null, r: EnrichResult, text: string | null = null): Promise<void> {
  // A placeholder is not a place ("Off Site", "Various locations, Kenya" keeps Kenya), whatever reader found it.
  const place = facts ? tidiedPlace({ city: facts.city, location_text: facts.locationText, country_code: facts.countryCode }) : null;
  const f = facts && place ? { ...facts, city: place.city, locationText: place.location_text, countryCode: place.country_code } : facts;
  // Never a closing date on or before the day the vacancy was published (or first seen), in any time zone
  // the employer may write that day in: that is the posting date, read by mistake.
  const deadline = closingAfterPublished(plausibleDeadline(f?.deadline ?? null), job.since ?? null);
  const placeEmpty = !job.country_code && !job.location_text;
  if (f) {
    if (!job.deadline && deadline) r.filled.deadline++;
    if (placeEmpty && (f.countryCode || f.locationText)) r.filled.place++;
    if (!job.job_type && f.jobType) r.filled.jobType++;
    if (!job.grade && f.grade) r.filled.grade++;
    if (job.min_experience_years == null && f.experienceYears != null) r.filled.experience++;
    if (!job.languages?.length && f.languages?.length) r.filled.languages++;
  }
  const fromSystem = Boolean(f?.via && ["oracle", "workday", "smartrecruiters", "uncareers"].includes(f.via));
  const pagePlace = Boolean(f?.countryCode || f?.locationText);
  await sql`
    update jobs set
      page_checked_at = now(), page_attempts = page_attempts + 1, page_result = ${result},
      page_text = coalesce(${text}, page_text),
      -- New page text: read again for "nationals only" (markLocalOnly).
      local_only = case when ${text}::text is not null and local_only = false then null else local_only end,
      page_deadline = coalesce(${deadline}::date, page_deadline),
      -- The page's place as one fact: a new one replaces the old one whole, none keeps it.
      page_country_code = case when ${pagePlace} then ${f?.countryCode ?? null} else page_country_code end,
      page_city = case when ${pagePlace} then ${f?.city ?? null} else page_city end,
      page_location_text = case when ${pagePlace} then ${f?.locationText?.slice(0, 200) ?? null} else page_location_text end,
      page_job_type = coalesce(${f?.jobType ?? null}, page_job_type),
      page_grade = coalesce(${f?.grade ?? null}, page_grade),
      page_experience_years = coalesce(${f?.experienceYears ?? null}::int, page_experience_years),
      page_languages = coalesce(${f?.languages ?? null}::text[], page_languages),
      -- The employer's page wins over a date one day later from the feed (its takedown date, or the same
      -- deadline read in another time zone): applicants must not be told a day too many.
      -- And a recruitment system's own date (oracle, workday, …) wins when it is earlier: the feed may carry
      -- the posting's end date, a week after applications close (IOM's "Apply by").
      deadline = case when ${deadline}::date is not null and (deadline = ${deadline}::date + 1 or (${fromSystem} and ${deadline}::date < deadline and ${deadline}::date >= current_date)) then ${deadline}::date else coalesce(deadline, ${deadline}::date) end,
      country_code = case when country_code is null and location_text is null then ${f?.countryCode ?? null} else country_code end,
      city = case when country_code is null and location_text is null then ${f?.city ?? null} else city end,
      location_text = case when country_code is null and location_text is null then ${f?.locationText?.slice(0, 200) ?? null} else location_text end,
      job_type = coalesce(job_type, ${f?.jobType ?? null}),
      grade = coalesce(grade, ${f?.grade ?? null}),
      min_experience_years = coalesce(min_experience_years, ${f?.experienceYears ?? null}),
      languages = case when coalesce(cardinality(languages), 0) = 0 then ${f?.languages ?? null} else languages end,
      -- New facts, or new page text (the passes that read only changed listings must see it: tidyLanguages).
      updated_at = case when ${f ? hasFacts(f) : false} or (${text}::text is not null and ${text}::text is distinct from page_text) then now() else updated_at end
    where id = ${job.id}`;
}

/**
 * Listings not read because the address they would be read from refused us (in this run, or a "not
 * before" time an earlier run kept): written as a failed reading ('error', one attempt more), so the
 * 6-hour retry and the attempt limit apply to them like to any other, and they do not stay at the
 * front of the queue for the next run. No request is made for them. Exported for the database tests.
 */
export async function saveRefused(ids: number[]): Promise<void> {
  if (!ids.length) return;
  await sql`update jobs set page_checked_at = now(), page_attempts = page_attempts + 1, page_result = 'error' where id = any(${ids})`;
}

/**
 * Works through a queue of listings, one website at a time per worker, `limit` listings at most.
 * A listing whose address is refused (refusedNow: before the run, or by an answer earlier in it) is
 * handed to `skip` without a request and does not count towards `limit`: the next listing in the
 * queue takes its place. `group` names the website a listing's requests go to, so no website sees
 * two requests at once. Exported for the tests.
 */
export async function perWebsite<T>(o: {
  items: T[]; limit: number; concurrency: number;
  group: (t: T) => string; refusedNow: (t: T) => boolean;
  skip: (t: T[]) => Promise<void>; work: (t: T) => Promise<void>; stop: () => boolean;
}): Promise<{ done: number; skipped: number }> {
  const pending = [...o.items];
  const queues = new Map<string, T[]>();
  const order: string[] = [];
  const busy = new Set<string>();
  let taken = 0, done = 0, skipped = 0;
  // Fills the queues up to `limit`, refused listings set aside (and written) as they are met.
  async function take(): Promise<void> {
    const aside: T[] = [];
    while (taken < o.limit && pending.length) {
      const t = pending.shift()!;
      if (o.refusedNow(t)) { aside.push(t); continue; }
      const g = o.group(t);
      if (!queues.has(g)) queues.set(g, []);
      queues.get(g)!.push(t);
      if (!busy.has(g) && !order.includes(g)) order.push(g);
      taken++;
    }
    if (aside.length) { skipped += aside.length; await o.skip(aside); }
  }
  await take();
  async function worker(): Promise<void> {
    for (let g = order.shift(); g !== undefined; g = order.shift()) {
      busy.add(g);
      const q = queues.get(g)!;
      let first = true;
      while (q.length) {
        if (o.stop()) { busy.delete(g); return; }
        const t = q.shift()!;
        if (o.refusedNow(t)) { skipped++; taken--; await o.skip([t]); await take(); continue; }
        if (!first) await pause(_timing.perHostDelayMs);
        first = false;
        await o.work(t);
        done++;
      }
      busy.delete(g);
    }
  }
  await Promise.all(Array.from({ length: o.concurrency }, worker));
  return { done, skipped };
}

/** The addresses a listing's facts are asked from are all refused: its recruitment system's data (if any) and its page. */
function readRefused(applyUrl: string): boolean {
  const system = systemApiUrl(applyUrl);
  return isRefusedUrl(applyUrl) && (!system || isRefusedUrl(system.api));
}

function noteLeftAlone(r: EnrichResult, url: string, n = 1): void {
  r.errorsBy ??= {};
  const key = `${refusalKey(url)}: refused (${refusalOfUrl(url) ?? "earlier"}), not asked again until later`;
  r.errorsBy[key] = (r.errorsBy[key] ?? 0) + n;
}

export async function enrichFromVacancyPages(opts: { limit?: number; budgetMs?: number; evenInTests?: boolean } = {}): Promise<EnrichResult> {
  const r: EnrichResult = { checked: 0, withFacts: 0, nothing: 0, blocked: 0, errors: 0, skipped: 0, refused: 0, rendered: 0, renderedWithFacts: 0, ai: { asked: 0, filled: 0, rejected: 0, tokensIn: 0, tokensOut: 0, why: {} }, filled: { deadline: 0, place: 0, jobType: 0, grade: 0, experience: 0, languages: 0 }, via: {} };
  // Tests never visit real websites (the readers have their own unit tests; the database tests stub fetch).
  if (!S.enabled || (process.env.VITEST && !opts.evenInTests)) return r;
  await startRun();
  const started = Date.now();
  const budget = opts.budgetMs ?? S.budgetMs;
  // The whole queue in its order, light (id and link): listings whose website refused us are written as
  // such and set aside without counting towards the run's limit, so they never hold its front.
  const queue = await sql<{ id: number; apply_url: string; apply_host: string }[]>`
    select id::int as id, apply_url, apply_host
      from jobs
     where status = 'active' and not is_demo
       and (page_checked_at is null
            or (page_result = 'none' and page_attempts < ${S.maxAttempts}
                and page_checked_at < now() - make_interval(days => ${S.retryDays}))
            or (page_result = 'error' and page_attempts < ${S.maxAttempts}
                and page_checked_at < now() - make_interval(hours => ${S.retryErrorHours}))
            -- Sites change their robots.txt: a page closed to robots is asked again now and then.
            or (page_result = 'blocked' and page_attempts < ${S.maxAttempts}
                and page_checked_at < now() - make_interval(days => ${S.retryDays})))
     order by page_checked_at nulls first, first_seen_at desc`;
  const builtByScript: DueJob[] = [];
  const robots = new Map<string, RobotsRules>();

  const ran = await perWebsite({
    items: queue, limit: opts.limit ?? S.perRun, concurrency: S.concurrency,
    group: (j) => contactedHost(j.apply_url, j.apply_host),
    // Job boards and PDFs are never asked anything, refused or not.
    refusedNow: (j) => !isListingSite(j.apply_host) && !/\.pdf(?:$|[?#])/i.test(j.apply_url) && readRefused(j.apply_url),
    stop: () => Date.now() - started > budget,
    skip: async (jobs) => {
      r.refused += jobs.length;
      for (const j of jobs) noteLeftAlone(r, j.apply_url);
      await saveRefused(jobs.map((j) => j.id));
    },
    work: async (q) => {
      const [job] = await sql<DueJob[]>`
        select id::int as id, title, apply_url, apply_host, deadline::text as deadline, country_code, location_text, job_type, grade, min_experience_years, languages, page_attempts, description_html, ai_checked_at, organization_id::int as organization_id,
               ${SINCE()} as since
          from jobs where id = ${q.id}`;
      if (!job) return;
      r.checked++;
      if (isListingSite(job.apply_host) || /\.pdf(?:$|[?#])/i.test(job.apply_url)) {
        r.skipped++;
        await save(job, "skipped", null, r);
        return;
      }
      try {
        const read = await readFacts(job, robots);
        const facts = await withAi(job, read.facts, pageTextOf(read.html) ?? feedTextOf(job), r);
        if (facts && hasFacts(facts)) {
          r.withFacts++;
          r.via[facts.via] = (r.via[facts.via] ?? 0) + 1;
          await save(job, "ok", facts, r, pageTextOf(read.html));
        } else {
          r.nothing++;
          await save(job, "none", null, r, pageTextOf(read.html));
        }
      } catch (e) {
        if (e instanceof BuiltByScript) builtByScript.push(job); // read with a browser below
        // The page can't be read: the AI reads the feed's own text instead (closed to robots: now;
        // unreachable or refused: on the last try, as the page may come back).
        else if (e instanceof BlockedByRobots) { r.blocked++; await save(job, "blocked", await withAi(job, null, feedTextOf(job), r), r); }
        else {
          // A refusal (this listing's own request, or its data address's on the same website) is a failed reading too.
          const why = e instanceof HostRefused ? "refused" : e instanceof Error && e.message ? e.message.replace(/https?:\/\/\S+/g, "").slice(0, 60) : e instanceof Error ? e.name : "error";
          const host = contactedHost(job.apply_url, job.apply_host);
          r.errorsBy ??= {};
          r.errorsBy[`${host}: ${why}`] = (r.errorsBy[`${host}: ${why}`] ?? 0) + 1;
          r.errors++; await save(job, "error", await withAi(job, null, feedTextOf(job), r, job.page_attempts + 1 >= S.maxAttempts), r);
        }
      }
    },
  });
  void ran;
  await readBuiltByScript(builtByScript, Date.now(), S.browserBudgetMs, r);
  await aiFillGaps(r);
  return r;
}

/**
 * The day a closing date must come after, as the employer may have written the day it published: the
 * vacancy's publication (else first-seen) time plus 14 hours (the furthest time zone ahead of UTC), as
 * a calendar day. A closing date on or before it is not believed (dates.ts, closingAfterPublished).
 */
const SINCE = () => sql`((coalesce(published_at, first_seen_at) at time zone 'utc') + interval '14 hours')::date::text`;

/** Pages whose text arrives through JavaScript: one headless browser, one page at a time. */
async function readBuiltByScript(jobs: DueJob[], started: number, budget: number, r: EnrichResult): Promise<void> {
  if (!jobs.length) return;
  // A website that refused us (here or earlier) is not opened in the browser either; a 403 or 429 the browser gets is a refusal.
  // No browser is started when every page left is on a refusing website.
  const renderer = Date.now() - started < budget && jobs.some((j) => !isRefusedUrl(j.apply_url)) ? await openRenderer({
    refused: (url) => isRefusedUrl(url),
    onRefused: (url, status, retryAfter) => noteRefusal(url, refusalOf(status, retryAfter) ?? `HTTP ${status}`, retryAfter),
  }) : null;
  try {
    for (const job of jobs) {
      if (isRefusedUrl(job.apply_url)) {
        r.refused++; noteLeftAlone(r, job.apply_url);
        await save(job, "error", await withAi(job, null, feedTextOf(job), r, job.page_attempts + 1 >= S.maxAttempts), r);
        continue;
      }
      const html = renderer && Date.now() - started < budget ? await renderer.render(job.apply_url) : null;
      // The browser's own request was refused: a failed reading, like any refused request.
      if (!html && isRefusedUrl(job.apply_url)) {
        r.errors++;
        await save(job, "error", await withAi(job, null, feedTextOf(job), r, job.page_attempts + 1 >= S.maxAttempts), r);
        if (renderer) await pause(_timing.perHostDelayMs);
        continue;
      }
      const facts = await withAi(job, html ? factsFromPage(job.title, job.apply_url, html) : null, pageTextOf(html) ?? feedTextOf(job), r);
      if (html) r.rendered++;
      if (facts && hasFacts(facts)) {
        r.withFacts++;
        if (html) r.renderedWithFacts++;
        r.via[facts.via] = (r.via[facts.via] ?? 0) + 1;
        await save(job, "ok", facts, r, pageTextOf(html));
      } else {
        r.nothing++;
        await save(job, "none", null, r, pageTextOf(html));
      }
      if (renderer) await pause(_timing.perHostDelayMs);
    }
  } finally {
    await renderer?.close();
  }
}

/**
 * Open vacancies whose page has been read (or couldn't be) and that still lack a closing date, a
 * place, a contract type or a grade: the AI reads their kept text once (the employer's page text,
 * else the feed's description; nothing is fetched). Only empty fields are filled, and the values
 * are also kept as page facts so a later re-import doesn't drop them (withPageFacts in sync.ts).
 */
async function aiFillGaps(r: EnrichResult): Promise<void> {
  if (!process.env.DEEPSEEK_API_KEY) return;
  const room = S.aiPerRun - r.ai.asked;
  if (room <= 0) return;
  const jobs = await sql<(DueJob & { page_text: string | null })[]>`
    select id::int as id, title, apply_url, apply_host, deadline::text as deadline, country_code, location_text, job_type, grade,
           min_experience_years, languages, page_attempts, description_html, ai_checked_at, organization_id::int as organization_id, page_text,
           ${SINCE()} as since
      from jobs
     where status = 'active' and not is_demo and page_checked_at is not null
       and ((ai_checked_at is null
             and (deadline is null or (country_code is null and location_text is null) or job_type is null or grade is null or organization_id is null))
         -- Still without an employer or a place a week after the AI's last look: it looks again (the rules for
         -- accepting its answer get better; a listing missing only a closing date or grade is not asked twice).
         or (ai_checked_at < now() - interval '7 days'
             and (organization_id is null or (country_code is null and coalesce(location_text, '') = '' and coalesce(is_remote, false) = false))))
     order by ai_checked_at nulls first, first_seen_at desc
     limit ${room}`;
  const started = Date.now();
  const queue = [...jobs];
  async function worker() {
    for (let job = queue.shift(); job; job = queue.shift()) {
      if (Date.now() - started > S.aiBudgetMs) return;
      const f = await withAi(job, null, job.page_text ?? feedTextOf(job), r);
      if (!f) continue;
      const deadline = closingAfterPublished(plausibleDeadline(f.deadline), job.since ?? null);
      const place = !job.country_code && !job.location_text && f.countryCode;
      await sql`
        update jobs set
          page_deadline = coalesce(page_deadline, ${deadline}),
          deadline = case when ${deadline}::date is not null and deadline = ${deadline}::date + 1 then ${deadline}::date else coalesce(deadline, ${deadline}::date) end,
          page_country_code = coalesce(page_country_code, ${place ? f.countryCode : null}), page_city = coalesce(page_city, ${place ? f.city : null}),
          page_location_text = coalesce(page_location_text, ${place ? f.locationText : null}),
          country_code = case when country_code is null and location_text is null then ${place ? f.countryCode : null} else country_code end,
          city = case when country_code is null and location_text is null then ${place ? f.city : null} else city end,
          location_text = case when country_code is null and location_text is null then ${place ? f.locationText : null} else location_text end,
          page_job_type = coalesce(page_job_type, ${f.jobType}), job_type = coalesce(job_type, ${f.jobType}),
          page_grade = coalesce(page_grade, ${f.grade}), grade = coalesce(grade, ${f.grade}),
          updated_at = now()
        where id = ${job.id}`;
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
}

// ── Weekly "still open?" check ─────────────

export type RecheckResult = { checked: number; closed: number; open: number; unknown: number; reopened: number; refused: number };

type UndatedJob = { id: number; apply_url: string; apply_host: string; dated: boolean };

/**
 * What a check of the employer's page found:
 *  - "closed": the page is gone (404/410) or the recruitment system marks the job inactive; for a job
 *    without a closing date, also a page that says applications are closed;
 *  - "stated": a job whose closing date is still ahead, and its page says in so many words that this
 *    vacancy is filled, withdrawn, cancelled or closed (pageSaysClosed's strict form). The listing is
 *    hidden, and checked again: when a later reading no longer finds the statement, it is listed again;
 *  - "open"; or "unknown" (blocked, refused, unreachable, server error: the listing is left as it is).
 */
export type LiveState = "open" | "closed" | "stated" | "unknown";

/** What a page that could be read says of its vacancy. Pure, so it is unit-tested. */
export function pageLiveness(html: string, dated: boolean): "open" | "closed" | "stated" {
  if (dated) return pageSaysClosed(html, true) ? "stated" : "open";
  return pageSaysClosed(html) ? "closed" : "open";
}

async function liveness(job: UndatedJob, cache: Map<string, RobotsRules>): Promise<LiveState> {
  const system = systemApiUrl(job.apply_url);
  if (system) {
    if (!(await allowed(system.api, cache))) return "unknown";
    const res = await get(system.api, "application/json");
    if (res.status === 404 || res.status === 410) { await res.body?.cancel().catch(() => {}); return "closed"; }
    if (!res.ok) { await res.body?.cancel().catch(() => {}); return "unknown"; }
    try {
      return systemSaysClosed(system.via, JSON.parse(await readCapped(res, S.maxBytes))) ? "closed" : "open";
    } catch {
      return "unknown";
    }
  }
  if (!(await allowed(job.apply_url, cache))) return "unknown";
  const res = await get(job.apply_url, "text/html,application/xhtml+xml");
  if (res.status === 404 || res.status === 410) { await res.body?.cancel().catch(() => {}); return "closed"; }
  if (!res.ok || !/html|xml/i.test(res.headers.get("content-type") ?? "")) { await res.body?.cancel().catch(() => {}); return "unknown"; }
  const html = await readCapped(res, S.maxBytes);
  return pageLiveness(html, job.dated);
}

/**
 * Writes one check's finding. "closed" and "stated" hide an open listing (status 'archived'); "open"
 * lists again a listing hidden as "stated" whose closing date hasn't passed; "unknown" changes
 * nothing (a listing hidden as "stated" stays so, and is checked again). Returns whether it was
 * listed again. Exported for the database tests.
 */
export async function recordLiveness(id: number, state: LiveState): Promise<boolean> {
  const [row] = await sql<{ reopened: boolean }[]>`
    update jobs j set live_checked_at = now(),
      live_result = case when ${state} = 'unknown' and j.live_result = 'stated' then 'stated' else ${state} end,
      status = case when ${state} in ('closed', 'stated') and j.status = 'active' then 'archived'
                    when ${state} = 'open' and j.status = 'archived' and j.live_result = 'stated'
                         and (j.deadline is null or j.deadline >= (now() at time zone 'utc')::date) then 'active'
                    else j.status end,
      updated_at = case when ${state} in ('closed', 'stated') or (${state} = 'open' and j.status = 'archived' and j.live_result = 'stated') then now() else j.updated_at end
    from (select id, status as was from jobs where id = ${id}) old
    where j.id = old.id
    returning (old.was = 'archived' and j.status = 'active') as reopened`;
  return Boolean(row?.reopened);
}

/**
 * Open jobs not checked in the last `recheckDays`: is the employer's page still there? Jobs
 * without a closing date, and jobs whose closing date is more than a day off (an employer
 * can take a vacancy down early, or fill it). Closed ones are hidden at once (status 'archived', as for
 * undated jobs the feed stopped carrying); anything uncertain is left as it is. Listings hidden
 * because their page said "filled" or "withdrawn" while their closing date was ahead are read again
 * with them, and listed again when the page no longer says so.
 */
export async function recheckUndatedJobs(opts: { limit?: number; budgetMs?: number; evenInTests?: boolean } = {}): Promise<RecheckResult> {
  const r: RecheckResult = { checked: 0, closed: 0, open: 0, unknown: 0, reopened: 0, refused: 0 };
  if (!S.enabled || (process.env.VITEST && !opts.evenInTests)) return r;
  await startRun();
  const started = Date.now();
  const budget = opts.budgetMs ?? 4 * 60_000;
  // The whole queue in its order: listings that can't be asked (a refusing website, a job board, a PDF)
  // are written as "couldn't be checked" without counting towards the run's limit, so they never hold its front.
  const due = await sql<UndatedJob[]>`
    select id::int as id, apply_url, apply_host, deadline is not null as dated from jobs
     where not is_demo
       and ((status = 'active' and (deadline is null or deadline > now() + interval '1 day') and first_seen_at < now() - interval '2 days')
            or (status = 'archived' and live_result = 'stated' and (deadline is null or deadline >= (now() at time zone 'utc')::date)))
       and (live_checked_at is null or live_checked_at < now() - make_interval(days => ${S.recheckDays}))
     order by live_checked_at nulls first, first_seen_at`;
  const robots = new Map<string, RobotsRules>();
  const answered = new Set<string>();
  const waiting: { job: UndatedJob; account: string }[] = [];
  async function record(job: UndatedJob, state: LiveState) {
    r[state === "stated" ? "closed" : state]++;
    if (await recordLiveness(job.id, state)) r.reopened++;
  }
  const neverAsked = (j: UndatedJob) => isListingSite(j.apply_host) || /\.pdf(?:$|[?#])/i.test(j.apply_url);
  await perWebsite({
    items: due, limit: opts.limit ?? S.recheckPerRun, concurrency: S.concurrency,
    group: (j) => contactedHost(j.apply_url, j.apply_host),
    refusedNow: (j) => neverAsked(j) || liveRefused(j.apply_url),
    stop: () => Date.now() - started > budget,
    // Left as it is ("unknown" changes nothing but the time of the check), and checked again on the usual schedule.
    skip: async (jobs) => {
      for (const j of jobs) {
        if (!neverAsked(j)) r.refused++;
        await recordLiveness(j.id, "unknown");
      }
    },
    work: async (job) => {
      r.checked++;
      let state: LiveState = "unknown";
      try { state = await liveness(job, robots); } catch { state = "unknown"; }
      // Only when Workday's shared address is asked in place of the employer's own (workdaySharedAddress):
      // "not found" there may also mean the shared address doesn't serve that employer's site, so "gone"
      // counts only once another job of the same employer's site has answered in this run. With the
      // employer's own address (the setting off) "not found" is the job's own answer, as it always was.
      const account = S.workdaySharedAddress && /\.myworkdayjobs\.com\//i.test(job.apply_url) ? workdayAccount(job.apply_url) : null;
      if (account && state === "open") answered.add(account);
      if (account && state === "closed" && !answered.has(account)) { waiting.push({ job, account }); return; }
      await record(job, state);
    },
  });
  for (const w of waiting) await record(w.job, answered.has(w.account) ? "closed" : "unknown");
  return r;
}

/** The address the "still open?" check asks is refused: the recruitment system's data when the link has one, else the page. */
function liveRefused(applyUrl: string): boolean {
  const system = systemApiUrl(applyUrl);
  return isRefusedUrl(system ? system.api : applyUrl);
}

/** A Workday link's employer account and site ("theirc/External_Careers"), or null for other links. */
export function workdayAccount(url: string): string | null {
  const m = url.match(/^https:\/\/([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)\/job\//i)
    ?? url.match(/^https:\/\/wd\d+\.myworkdaysite\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?recruiting\/([^/?#]+)\/([^/?#]+)\/job\//i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

// ── Posts open only to nationals ─────────────

/**
 * Reads the text of open listings not checked yet (local_only null) for "open only to nationals of
 * the duty-station country" (saysNationalsOnly in src/lib/local-only.ts) and stores true or false.
 * The AI sets it too when it reads a page (withAi). Returns how many were found to be national posts.
 */
export async function markLocalOnly(limit = 3000): Promise<{ checked: number; national: number }> {
  const rows = await sql<{ id: number; title: string; country_code: string | null; description_html: string | null; page_text: string | null }[]>`
    select id::int as id, title, country_code, description_html, page_text from jobs
     where status = 'active' and local_only is null order by id desc limit ${limit}`;
  const yes: number[] = [];
  const no: number[] = [];
  for (const j of rows) {
    const text = `${j.title}\n${htmlToText(j.description_html ?? "")}\n${j.page_text ?? ""}`;
    (saysNationalsOnly(text, j.country_code) ? yes : no).push(j.id);
  }
  if (yes.length) await sql`update jobs set local_only = true where id = any(${yes})`;
  if (no.length) await sql`update jobs set local_only = false where id = any(${no}) and local_only is null`;
  return { checked: rows.length, national: yes.length };
}
