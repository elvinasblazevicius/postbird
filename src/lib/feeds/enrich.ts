/**
 * The vacancy-page step of the scheduled import: for open jobs whose employer page hasn't been
 * read yet (or is due a retry), read it once and fill in the facts the feed left out
 * (src/lib/feeds/vacancy-page.ts). Polite by design: robots.txt is obeyed for our name or "*",
 * job boards are never fetched (a PDF vacancy notice is read for its text: readPdfFacts), one request per website at a time with a pause between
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
import { isRemotePlace, knownOrgByName, toOrgRef } from "./extract";
import { countryByCode } from "@/config/countries";
import { htmlToText } from "@/lib/text";
import { markedDescription, vacancyHtml } from "@/lib/vacancy-text";
import { saysNationalsOnly } from "@/lib/local-only";
import { EMPTY_FACTS, factsFromPage, factsFromPdfText, factsFromSystem, hasFacts, jobPostingDescription, mainContentHtml, pageSaysClosed, plausibleDeadline, systemApiUrl, systemDescription, systemSaysClosed, type PageFacts } from "./vacancy-page";

const S = IMPORT_SETTINGS.vacancyPages;

export type EnrichResult = {
  checked: number; withFacts: number; nothing: number; blocked: number; errors: number; skipped: number;
  /** Unreachable pages by website and reason ("jobs.example.org: HTTP 403"), for the run summary. */
  errorsBy?: Record<string, number>;
  /** Pages built in the browser that were read with a headless browser (of them, how many gave facts). */
  rendered: number; renderedWithFacts: number;
  /** Pages the AI read for details the rules missed; values it filled; its token use. */
  ai: { asked: number; filled: number; rejected: number; tokensIn: number; tokensOut: number; why: Record<string, number> };
  filled: { deadline: number; place: number; jobType: number; grade: number; experience: number; languages: number };
  via: Record<string, number>;
};

type DueJob = {
  id: number; title: string; apply_url: string; apply_host: string;
  deadline: string | null; country_code: string | null; location_text: string | null; job_type: string | null;
  grade: string | null; min_experience_years: number | null; languages: string[] | null; page_attempts: number;
  description_html: string | null; ai_checked_at: Date | null; organization_id: number | null;
};

class BlockedByRobots extends Error {}
class NotReadable extends Error {}
/** The page's HTML is an empty shell filled in by JavaScript. */
class BuiltByScript extends Error {}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  return Buffer.from(await readCappedBytes(res, maxBytes)).toString("utf8");
}

async function readCappedBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) { await res.body?.cancel().catch(() => {}); throw new NotReadable("page too large"); }
  if (!res.body) return new Uint8Array();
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
  return new Uint8Array(Buffer.concat(chunks, total));
}

/** A vacancy notice published as a PDF (NATO's): its text, robots rules permitting. */
async function readPdfFacts(job: DueJob, cache: Map<string, RobotsRules>): Promise<PageFacts | null> {
  if (!(await mayRead(job.apply_url, cache))) throw new BlockedByRobots();
  const res = await get(job.apply_url, "application/pdf");
  if (res.status === 429) await backOff(new URL(job.apply_url).host.toLowerCase(), "HTTP 429");
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new NotReadable(`HTTP ${res.status}`); }
  const bytes = await readCappedBytes(res, S.maxBytes);
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const text = (await extractText(pdf, { mergePages: false })).text.join("\n");
    return factsFromPdfText(job.title, text);
  } catch {
    throw new NotReadable("PDF unreadable");
  }
}

async function get(url: string, accept: string): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), S.timeoutMs);
  try {
    return await fetch(url, { signal: ctrl.signal, redirect: "follow", headers: { "user-agent": S.userAgent, accept, "accept-language": "en" } });
  } finally {
    clearTimeout(timer);
  }
}

/** Why a host's robots.txt couldn't be read this run (for the run summary). */
const robotsWhy = new Map<string, string>();

// ── Websites that asked us to slow down ──────────────────────

/** How long a website that answered "too many requests" (429) is left alone, in hours. */
export const BACKOFF_HOURS = 6;
/** Websites backed off now (loaded at the start of each step, kept in host_backoff). */
let backedOff = new Set<string>();

export async function loadBackoff(): Promise<Set<string>> {
  if (process.env.VITEST) return backedOff;
  try {
    backedOff = new Set((await sql<{ host: string }[]>`select host from host_backoff where until > now()`).map((r) => r.host));
  } catch { /* table not there yet: no back-off */ }
  return backedOff;
}

/** A website answered 429 (or its robots.txt couldn't be read because of it): left alone for BACKOFF_HOURS. */
export async function backOff(host: string, reason: string): Promise<void> {
  backedOff.add(host);
  if (process.env.VITEST) return;
  await sql`insert into host_backoff (host, until, reason) values (${host}, now() + make_interval(hours => ${BACKOFF_HOURS}), ${reason})
    on conflict (host) do update set until = excluded.until, reason = excluded.reason`.catch(() => {});
}

/** Whether the scheduled import is leaving this website alone for now. */
export function isBackedOff(host: string): boolean {
  return backedOff.has(host.toLowerCase());
}

/** robots.txt per host for this run: missing or forbidden → no rules; unreachable → not now, try again on a later run. */
export async function robotsFor(host: string, cache: Map<string, RobotsRules>): Promise<RobotsRules> {
  const hit = cache.get(host);
  if (hit) return hit;
  // A website that asked us to slow down isn't asked again (not even for its robots.txt) until its back-off ends.
  if (isBackedOff(host)) { robotsWhy.set(host, "backed off after HTTP 429"); cache.set(host, "unreachable"); return "unreachable"; }
  // Two tries a few seconds apart: a busy server's first "try later" isn't its answer.
  let rules = await robotsOnce(host);
  if (rules === "unreachable") { await new Promise((res) => setTimeout(res, 3000)); rules = await robotsOnce(host); }
  // Still "too many requests": not asked again for some hours (every run would only spend its time on it).
  if (rules === "unreachable" && robotsWhy.get(host) === "HTTP 429") await backOff(host.toLowerCase(), "robots.txt: HTTP 429");
  cache.set(host, rules);
  return rules;
}

async function robotsOnce(host: string): Promise<RobotsRules> {
  let rules: RobotsRules;
  try {
    const res = await get(`https://${host}/robots.txt`, "text/plain");
    // RFC 9309: 4xx (except 429) means no rules; 5xx and 429 mean "can't tell yet".
    if (res.status >= 400 && res.status < 500 && res.status !== 429) { await res.body?.cancel().catch(() => {}); rules = "allow-all"; }
    else if (res.ok) {
      const body = await readCapped(res, 500_000);
      // A site that answers every address with its app page (no robots.txt at all) sets no rules.
      rules = /^\s*</.test(body) ? "allow-all" : parseRobots(body, S.robotsName);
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
async function readFacts(job: DueJob, cache: Map<string, RobotsRules>): Promise<{ facts: PageFacts | null } & PageText> {
  if (/\.pdf(?:$|[?#])/i.test(job.apply_url)) return { facts: await readPdfFacts(job, cache), text: null, html: null };
  const system = systemApiUrl(job.apply_url);
  // A system's job data when its robots.txt allows it; otherwise (or when it has nothing) the page itself,
  // which some systems allow while closing their data to robots (SmartRecruiters).
  if (system && (await mayRead(system.api, cache))) {
    const res = await get(system.api, "application/json");
    if (res.status === 429) { await res.body?.cancel().catch(() => {}); await backOff(new URL(system.api).host.toLowerCase(), "HTTP 429"); throw new NotReadable("HTTP 429"); }
    if (res.ok) {
      const data: unknown = JSON.parse(await readCapped(res, S.maxBytes));
      const facts = factsFromSystem(system.via, data);
      const own = systemDescription(system.via, data);
      if (hasFacts(facts)) return { facts, text: own ? pageTextOf(`<main>${own}</main>`) : null, html: vacancyHtml(own, job.title, true) };
    } else await res.body?.cancel().catch(() => {});
  }
  if (!(await mayRead(job.apply_url, cache))) throw new BlockedByRobots();
  const res = await get(job.apply_url, "text/html,application/xhtml+xml");
  if (res.status === 429) await backOff(new URL(job.apply_url).host.toLowerCase(), "HTTP 429");
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new NotReadable(`HTTP ${res.status}`); }
  const type = res.headers.get("content-type") ?? "";
  if (!/html|xml/i.test(type)) { await res.body?.cancel().catch(() => {}); throw new NotReadable("not an HTML page"); }
  // A redirect to a job board (or an expired-vacancy page on one) is not the employer's page.
  if (isListingSite(hostOf(res.url))) { await res.body?.cancel().catch(() => {}); throw new NotReadable("redirected to a job board"); }
  const html = await readCapped(res, S.maxBytes);
  const facts = factsFromPage(job.title, job.apply_url, html);
  if (!hasFacts(facts) && looksBuiltByScript(html)) throw new BuiltByScript();
  return { facts, ...pageTexts(job, html) };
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

/** What is kept of a page's text: plain for search and the AI (page_text), formatted for the vacancy's page (page_html). */
type PageText = { text: string | null; html: string | null };
const NO_TEXT: PageText = { text: null, html: null };

/** Whether migration 071 is applied: a scheduled run can start minutes before it. Asked until it is, then remembered. */
let pageHtmlColumn = false;
export async function hasPageHtml(): Promise<boolean> {
  if (!pageHtmlColumn) pageHtmlColumn = (await sql`select 1 from information_schema.columns where table_name = 'jobs' and column_name = 'page_html'`).length > 0;
  return pageHtmlColumn;
}

/** Of a web page: the description its own markup or its JobPosting record names, else its main content. */
function pageTexts(job: DueJob, html: string | null): PageText {
  if (!html) return NO_TEXT;
  const own = markedDescription(html) ?? jobPostingDescription(html);
  return { text: pageTextOf(html), html: vacancyHtml(own, job.title, true) ?? vacancyHtml(mainContentHtml(html), job.title, false, /<title[^>]{0,200}>([^<]{0,400})/i.exec(html)?.[1]) };
}

export async function save(job: DueJob, result: string, f: PageFacts | null, r: EnrichResult, page: PageText = NO_TEXT): Promise<void> {
  const { text } = page;
  const deadline = plausibleDeadline(f?.deadline ?? null);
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
  // A place from the employer's page replaces one a job board's listing gave (never a feed's own place).
  const boardPlaceOk = Boolean(f && (f.countryCode || f.locationText));
  await sql`
    update jobs set
      page_checked_at = now(), page_attempts = page_attempts + 1, page_result = ${result},
      page_text = coalesce(${text}, page_text), ${(await hasPageHtml()) ? sql`page_html = coalesce(${page.html}, page_html),` : sql``}
      -- New page text: read again for "nationals only" (markLocalOnly).
      local_only = case when ${text}::text is not null and local_only = false then null else local_only end,
      -- What an earlier reading found (or the AI, asked once per vacancy) stays when this one doesn't say it.
      page_deadline = coalesce(${deadline}::date, page_deadline), page_country_code = coalesce(${f?.countryCode ?? null}, page_country_code),
      page_city = case when ${Boolean(f?.countryCode || f?.locationText)} then ${f?.city ?? null} else page_city end,
      page_location_text = coalesce(${f?.locationText?.slice(0, 200) ?? null}, page_location_text),
      page_job_type = coalesce(${f?.jobType ?? null}, page_job_type), page_grade = coalesce(${f?.grade ?? null}, page_grade),
      page_experience_years = coalesce(${f?.experienceYears ?? null}::int, page_experience_years),
      page_languages = coalesce(${f?.languages ?? null}::text[], page_languages),
      -- The employer's page wins over a date one day later from the feed (its takedown date, or the same
      -- deadline read in another time zone): applicants must not be told a day too many.
      -- And a recruitment system's own date (oracle, workday, …) wins when it is earlier: the feed may carry
      -- the posting's end date, a week after applications close (IOM's "Apply by").
      -- The employer's page also wins over what a job board's listing said (board_facts, fillFactsFromBoards).
      deadline = case when ${deadline}::date is not null and (deadline = ${deadline}::date + 1 or deadline = (board_facts->>'deadline')::date or (${fromSystem} and ${deadline}::date < deadline and ${deadline}::date >= current_date)) then ${deadline}::date else coalesce(deadline, ${deadline}::date) end,
      country_code = case when (country_code is null and location_text is null) or (${boardPlaceOk} and country_code is not distinct from board_facts->>'countryCode' and location_text is not distinct from board_facts->>'locationText') then ${f?.countryCode ?? null} else country_code end,
      city = case when (country_code is null and location_text is null) or (${boardPlaceOk} and country_code is not distinct from board_facts->>'countryCode' and location_text is not distinct from board_facts->>'locationText') then ${f?.city ?? null} else city end,
      location_text = case when (country_code is null and location_text is null) or (${boardPlaceOk} and country_code is not distinct from board_facts->>'countryCode' and location_text is not distinct from board_facts->>'locationText') then ${f?.locationText?.slice(0, 200) ?? null} else location_text end,
      job_type = case when ${f?.jobType ?? null}::text is not null and job_type = board_facts->>'jobType' then ${f?.jobType ?? null} else coalesce(job_type, ${f?.jobType ?? null}) end,
      grade = case when ${f?.grade ?? null}::text is not null and grade = board_facts->>'grade' then ${f?.grade ?? null} else coalesce(grade, ${f?.grade ?? null}) end,
      min_experience_years = coalesce(min_experience_years, ${f?.experienceYears ?? null}),
      languages = case when coalesce(cardinality(languages), 0) = 0 then ${f?.languages ?? null} else languages end,
      -- The page's place is itself remote ("Home based", "Anywhere"): a remote job.
      is_remote = case when ${isRemotePlace(f?.locationText)} then true else is_remote end,
      updated_at = case when ${f ? hasFacts(f) : false} then now() else updated_at end
    where id = ${job.id}`;
}

export const emptyEnrichResult = (): EnrichResult => ({ checked: 0, withFacts: 0, nothing: 0, blocked: 0, errors: 0, skipped: 0, rendered: 0, renderedWithFacts: 0, ai: { asked: 0, filled: 0, rejected: 0, tokensIn: 0, tokensOut: 0, why: {} }, filled: { deadline: 0, place: 0, jobType: 0, grade: 0, experience: 0, languages: 0 }, via: {} });

export async function enrichFromVacancyPages(opts: { limit?: number; budgetMs?: number } = {}): Promise<EnrichResult> {
  const r = emptyEnrichResult();
  // Tests never visit real websites (the readers have their own unit tests).
  if (!S.enabled || process.env.VITEST) return r;
  const started = Date.now();
  const skipHosts = [...(await loadBackoff())];
  const budget = opts.budgetMs ?? S.budgetMs;
  const due = await sql<DueJob[]>`
    select id::int as id, title, apply_url, apply_host, deadline::text as deadline, country_code, location_text, job_type, grade, min_experience_years, languages, page_attempts, description_html, ai_checked_at, organization_id::int as organization_id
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
       -- Websites backed off after "too many requests" wait (their jobs stay due, without using a try).
       and lower(split_part(split_part(apply_url, '://', 2), '/', 1)) <> all(${skipHosts})
     order by page_checked_at nulls first, first_seen_at desc
     limit ${opts.limit ?? S.perRun}`;

  // One queue per website; each worker takes a whole website, so no site sees two requests at once.
  const byHost = new Map<string, DueJob[]>();
  for (const j of due) {
    const host = (() => { try { return new URL(j.apply_url).host; } catch { return j.apply_host; } })();
    byHost.set(host, [...(byHost.get(host) ?? []), j]);
  }
  const hosts = [...byHost.keys()];
  const robots = new Map<string, RobotsRules>();
  const builtByScript: DueJob[] = [];

  async function worker() {
    for (let host = hosts.shift(); host !== undefined; host = hosts.shift()) {
      for (const job of byHost.get(host)!) {
        if (Date.now() - started > budget) return;
        r.checked++;
        if (isListingSite(job.apply_host)) {
          r.skipped++;
          await save(job, "skipped", null, r);
          continue;
        }
        try {
          const read = await readFacts(job, robots);
          const facts = await withAi(job, read.facts, read.text ?? feedTextOf(job), r);
          if (facts && hasFacts(facts)) {
            r.withFacts++;
            r.via[facts.via] = (r.via[facts.via] ?? 0) + 1;
            await save(job, "ok", facts, r, read);
          } else {
            r.nothing++;
            await save(job, "none", null, r, read);
          }
        } catch (e) {
          if (e instanceof BuiltByScript) builtByScript.push(job); // read with a browser below
          // The page can't be read: the AI reads the feed's own text instead (closed to robots: now;
          // unreachable: on the last try, as the page may come back).
          else if (e instanceof BlockedByRobots) { r.blocked++; await save(job, "blocked", await withAi(job, null, feedTextOf(job), r), r); }
          else {
            const why = e instanceof Error && e.message ? e.message.replace(/https?:\/\/\S+/g, "").slice(0, 60) : e instanceof Error ? e.name : "error";
            r.errorsBy ??= {};
            r.errorsBy[`${host}: ${why}`] = (r.errorsBy[`${host}: ${why}`] ?? 0) + 1;
            r.errors++; await save(job, "error", await withAi(job, null, feedTextOf(job), r, job.page_attempts + 1 >= S.maxAttempts), r);
          }
        }
        await new Promise((res) => setTimeout(res, S.perHostDelayMs));
      }
    }
  }
  await Promise.all(Array.from({ length: S.concurrency }, worker));
  await readBuiltByScript(builtByScript, Date.now(), S.browserBudgetMs, r);
  await aiFillGaps(r);
  return r;
}

/** Pages whose text arrives through JavaScript: one headless browser, one page at a time. */
async function readBuiltByScript(jobs: DueJob[], started: number, budget: number, r: EnrichResult): Promise<void> {
  if (!jobs.length) return;
  const renderer = Date.now() - started < budget ? await openRenderer() : null;
  try {
    for (const job of jobs) {
      const html = renderer && Date.now() - started < budget ? await renderer.render(job.apply_url) : null;
      const page = pageTexts(job, html);
      const facts = await withAi(job, html ? factsFromPage(job.title, job.apply_url, html) : null, page.text ?? feedTextOf(job), r);
      if (html) r.rendered++;
      if (facts && hasFacts(facts)) {
        r.withFacts++;
        if (html) r.renderedWithFacts++;
        r.via[facts.via] = (r.via[facts.via] ?? 0) + 1;
        await save(job, "ok", facts, r, page);
      } else {
        r.nothing++;
        await save(job, "none", null, r, page);
      }
      if (renderer) await new Promise((res) => setTimeout(res, S.perHostDelayMs));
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
           min_experience_years, languages, page_attempts, description_html, ai_checked_at, organization_id::int as organization_id, page_text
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
      const deadline = plausibleDeadline(f.deadline);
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

export type RecheckResult = { checked: number; closed: number; open: number; unknown: number };

type UndatedJob = { id: number; apply_url: string; apply_host: string; dated: boolean };

/**
 * "closed", "open", or "unknown" (blocked, unreachable, server error: the listing is left alone).
 * For a job with a closing date only hard signals count (the page is gone, or the recruitment
 * system marks it inactive): wording on the page that sounds closed is not enough to hide it early.
 */
async function liveness(job: UndatedJob, cache: Map<string, RobotsRules>): Promise<"open" | "closed" | "unknown"> {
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
  return !job.dated && pageSaysClosed(html) ? "closed" : "open";
}

/**
 * Open jobs not checked in the last `recheckDays`: is the employer's page still there? Jobs
 * without a closing date, and jobs whose closing date is more than a few days off (an employer
 * can take a vacancy down early). Closed ones are hidden at once (status 'archived', as for
 * undated jobs the feed stopped carrying); anything uncertain is left as it is.
 */
export async function recheckUndatedJobs(opts: { limit?: number; budgetMs?: number } = {}): Promise<RecheckResult> {
  const r: RecheckResult = { checked: 0, closed: 0, open: 0, unknown: 0 };
  if (!S.enabled || process.env.VITEST) return r;
  const started = Date.now();
  const budget = opts.budgetMs ?? 4 * 60_000;
  await loadBackoff();
  const due = await sql<UndatedJob[]>`
    select id::int as id, apply_url, apply_host, deadline is not null as dated from jobs
     where status = 'active' and not is_demo
       and (deadline is null or deadline > now() + interval '3 days')
       and first_seen_at < now() - interval '2 days'
       and (live_checked_at is null or live_checked_at < now() - make_interval(days => ${S.recheckDays}))
     order by live_checked_at nulls first, first_seen_at
     limit ${opts.limit ?? S.recheckPerRun}`;
  const byHost = new Map<string, UndatedJob[]>();
  for (const j of due) {
    if (isListingSite(j.apply_host) || /\.pdf(?:$|[?#])/i.test(j.apply_url)) continue;
    const host = (() => { try { return new URL(j.apply_url).host; } catch { return j.apply_host; } })();
    if (isBackedOff(host)) continue; // asked us to slow down: checked after its back-off
    byHost.set(host, [...(byHost.get(host) ?? []), j]);
  }
  const hosts = [...byHost.keys()];
  const robots = new Map<string, RobotsRules>();
  async function worker() {
    for (let host = hosts.shift(); host !== undefined; host = hosts.shift()) {
      for (const job of byHost.get(host)!) {
        if (Date.now() - started > budget) return;
        r.checked++;
        let state: "open" | "closed" | "unknown" = "unknown";
        try { state = await liveness(job, robots); } catch { state = "unknown"; }
        r[state]++;
        await sql`
          update jobs set live_checked_at = now(), live_result = ${state},
            status = case when ${state} = 'closed' and status = 'active' then 'archived' else status end,
            updated_at = case when ${state} = 'closed' then now() else updated_at end
          where id = ${job.id}`;
        await new Promise((res) => setTimeout(res, S.perHostDelayMs));
      }
    }
  }
  await Promise.all(Array.from({ length: S.concurrency }, worker));
  return r;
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

/** For the tests: the step that stores a page's facts. */
export const _internal = { save };
