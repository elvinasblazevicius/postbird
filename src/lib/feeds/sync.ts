/**
 * Feed synchronisation: download every active feed, turn items into jobs,
 * de-duplicate, update, expire, and log everything to sync_runs/sync_items.
 */
import { OPEN_DAY_ZONE, openDayToday } from "@/lib/open-day";
import { IMPORT_SETTINGS } from "@/config/import";
import { sql } from "@/lib/db";
import { removeDuplicateListings } from "./dedupe";
import { tidyListings } from "./tidy";
import type { RawItem } from "./parse";
import { normalizeItem, ItemSkipped, type ContentPolicy, type NormalizedJob } from "./extract";
import { parseFeed, FeedParseError } from "./parse";
import { refreshOrgLogos } from "./logos";
import { addEmployerLinksFromBoards, fillFactsFromBoards, type BoardFacts } from "./board-links";
import { hasPageHtml, enrichFromVacancyPages, markLocalOnly, recheckUndatedJobs } from "./enrich";
import { plausibleDeadline } from "./vacancy-page";
import { fillEducation } from "./education";
import { cleanupRateLimits } from "@/lib/rate-limit";
import { purgeStaleSubscribers } from "@/lib/subscribers";
import { forgetExpiredSignInLinks } from "@/lib/account";
import { purgeOpsEvents, recordOpsEvent } from "@/lib/ops-events";
import { reduceOldClickIds } from "@/lib/analytics";
import { canonicalizeUrl, isAggregatorUrl, LISTING_HOSTS } from "./url";
import { isBareFrontPage } from "@/lib/apply-link";
import { isJunkTitle } from "./title";
import { knownOrgByHost, knownOrgByName, toOrgRef } from "./extract";
import { isArticleLink } from "./employer-link";
import { checkDeepSeekBalance } from "@/lib/ai-credit";
import { forgetOldNetworks } from "@/lib/analytics";
import { KNOWN_ORGS } from "@/config/organizations";

export type SyncTrigger = "cron" | "manual" | "cli";

export type SyncResult = {
  runId: number;
  status: "success" | "partial" | "failed" | "skipped";
  feedsTotal: number;
  feedsFailed: number;
  itemsSeen: number;
  created: number;
  updated: number;
  unchanged: number;
  duplicates: number;
  itemsFailed: number;
  expired: number;
  message: string | null;
  /** One entry per feed that was read (no feed addresses: they can contain access tokens). */
  feeds: FeedReport[];
};

export type FeedReport = { id: number; name: string; status: "ok" | "error" | "not_reached"; items: number; error: string | null };

type FeedRow = {
  id: number;
  name: string;
  url: string;
  default_organization: string | null;
  content_policy: ContentPolicy;
  last_ok_at: Date | null;
};

type ExistingJob = {
  id: number;
  url_hash: string;
  fingerprint: string | null;
  status: string;
  primary_feed_id: number | null;
  category_locked: boolean;
  apply_host: string;
  apply_url: string;
  source_host: string | null;
  organization_id: number | null;
  title: string; slug: string; country_code: string | null; city: string | null; location_text: string | null;
  is_remote: boolean | null; category: string; job_type: string | null; grade: string | null; reference: string | null;
  languages: string[] | null; desirable_languages: string[] | null; min_experience_years: number | null;
  summary: string | null; description_html: string | null; content_policy: string;
  published_at: Date | null; deadline: string | null;
  page_deadline: string | null; page_country_code: string | null; page_city: string | null; page_location_text: string | null;
  page_job_type: string | null; page_grade: string | null; page_experience_years: number | null; page_languages: string[] | null;
  live_result: string | null;
  board_facts: BoardFacts | null;
};

/**
 * The feed item's facts, with what the employer's vacancy page said (read by the vacancy-page step)
 * filling the gaps, then what a job board's listing page said (fillFactsFromBoards in board-links.ts),
 * so a re-import never wipes a closing date or place the feed doesn't carry.
 */
export function withPageFacts(j: NormalizedJob, ex: Pick<ExistingJob, "page_deadline" | "page_country_code" | "page_city" | "page_location_text" | "page_job_type" | "page_grade" | "page_experience_years" | "page_languages"> & { board_facts?: BoardFacts | null }): NormalizedJob {
  const b = ex.board_facts ?? null;
  const noPlace = !j.countryCode && !j.locationText;
  const pagePlace = Boolean(ex.page_country_code || ex.page_location_text);
  const boardPlace = noPlace && !pagePlace && b && (b.countryCode || b.locationText) ? b : null;
  const boardDeadline = b?.deadline ? plausibleDeadline(b.deadline) : null;
  return {
    ...j,
    deadline: j.deadline ?? (ex.page_deadline ? String(ex.page_deadline).slice(0, 10) : boardDeadline),
    countryCode: boardPlace ? boardPlace.countryCode : noPlace ? ex.page_country_code : j.countryCode,
    city: boardPlace ? boardPlace.city : noPlace ? ex.page_city : j.city,
    locationText: boardPlace ? boardPlace.locationText : noPlace ? ex.page_location_text : j.locationText,
    jobType: j.jobType ?? ex.page_job_type ?? b?.jobType ?? null,
    grade: j.grade ?? ex.page_grade ?? b?.grade ?? null,
    minExperienceYears: j.minExperienceYears ?? ex.page_experience_years ?? b?.experienceYears ?? null,
    languages: j.languages?.length ? j.languages : ex.page_languages?.length ? ex.page_languages : b?.languages?.length ? b.languages : ex.page_languages,
  };
}

type ItemLog = { feed_id: number | null; job_id: number | null; outcome: string; title: string | null; url: string | null; message: string | null };

const USER_AGENT = "193Flags-FeedSync/1.0 (job feed importer)";
/**
 * How long one sync may run. The scheduled import runs from GitHub Actions
 * (no limit). When triggered through the website ("Sync now" or the cron
 * URL) it must finish within the host's request limit: 10 s on Netlify's
 * free plan. Unfinished items are picked up next time.
 */
function timeBudgetMs(trigger: SyncTrigger): number {
  if (trigger === "cli") return Number.POSITIVE_INFINITY; // GitHub Actions / command line
  const fromEnv = Number(process.env.SYNC_TIME_BUDGET_MS);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return process.env.VERCEL ? 240_000 : 7_500; // Netlify free plan: 10 s per request, minus start-up time
}

/**
 * Part of a website-triggered run's budget kept back for the work after the
 * feeds: expiring listings, saving the item log, closing the run and
 * releasing the lock. Feeds and items stop this long before the budget ends.
 */
export const CLEANUP_RESERVE_MS = 2_500;

/** Website-triggered runs hold the lock briefly, so a run the host kills mid-way blocks the next one for at most a minute. */
// The scheduled import can run 30+ minutes after an outage (catch-up reads, pages, AI), so its lock
// lasts as long as the GitHub job may (timeout-minutes: 45 in scheduled.yml). A crashed run's lock can
// then make the next scheduled run skip once.
const LOCK_MINUTES = { cli: 45, website: 1 } as const;

/** Runs still "running" after this long were stopped by the host (time limit) and are marked as failed. */
const STALE_RUN_MINUTES = 46;

// ── Feeds from environment variables ─────────────────────────

/** Inoreader replaces an output feed with one "Feed suspended!" notice when the owner's Pro plan lapses. */
export function isSuspendedInoreaderFeed(items: RawItem[]): boolean {
  return items.length > 0 && items.length <= 2 && items.every((i) =>
    /inoreader\.com\/upgrade\//i.test(i.guid ?? "") ||
    (/^\s*feed suspended/i.test(i.title) && i.links.every((u) => isAggregatorUrl(u))));
}

/** Add feeds listed in INOREADER_FEED_URLS (one per line or comma-separated; optional "Name | URL"). */
export async function ensureEnvFeeds(): Promise<number> {
  const raw = process.env.INOREADER_FEED_URLS || process.env.FEED_URLS || "";
  const entries = raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  let added = 0;
  for (const [i, entry] of entries.entries()) {
    const [maybeName, maybeUrl] = entry.includes("|") ? entry.split("|").map((s) => s.trim()) : [null, entry];
    const url = maybeUrl;
    if (!/^https?:\/\//i.test(url)) continue;
    const name = maybeName || `Inoreader feed ${i + 1}`;
    const rows = await sql`
      insert into feeds (name, url, from_env, content_policy)
      values (${name}, ${url}, true, ${IMPORT_SETTINGS.defaultContentPolicy})
      on conflict (url) do nothing
      returning id`;
    added += rows.length;
  }
  return added;
}

// ── Locking ──────────────────────────────────────────────────

/** Takes the named lock for `minutes` (fractions allowed) unless someone else holds it. */
export async function acquireLock(name: string, holder: string, minutes: number): Promise<boolean> {
  const seconds = Math.max(1, Math.round(minutes * 60));
  const rows = await sql`
    update locks set locked_until = now() + make_interval(secs => ${seconds}), holder = ${holder}
    where name = ${name} and (locked_until is null or locked_until < now())
    returning name`;
  return rows.length === 1;
}

export async function releaseLock(name: string, holder: string): Promise<void> {
  await sql`update locks set locked_until = null where name = ${name} and holder = ${holder}`;
}

// ── Fetching ─────────────────────────────────────────────────

export const MAX_FEED_BYTES = 15_000_000;

class FeedTooLarge extends Error {
  constructor() {
    super(`Feed is larger than ${Math.round(MAX_FEED_BYTES / 1_000_000)} MB and was skipped.`);
  }
}

/** Reads a response body as UTF-8, giving up as soon as it passes `maxBytes` (nothing beyond that is downloaded). */
async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new FeedTooLarge();
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new FeedTooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

/**
 * True when a feed returned as many items as asked for and even the oldest is newer than the last
 * successful import: new items older than these may not have been reached. Items without a date
 * don't count; with no earlier import there is nothing to compare with.
 */
export function mayHaveGap(items: { published: string | null; updated: string | null }[], asked: number, lastOk: Date | null): boolean {
  if (!lastOk || items.length < asked) return false;
  const times = items.map((i) => Date.parse(i.published ?? i.updated ?? "")).filter((t) => Number.isFinite(t));
  if (!times.length) return false;
  return Math.min(...times) > new Date(lastOk).getTime();
}

/** Inoreader output feeds send 20 items unless asked for more (IMPORT_SETTINGS.inoreaderItems). */
export function withInoreaderItemCount(url: string, n: number = IMPORT_SETTINGS.inoreaderItems): string {
  try {
    const u = new URL(url);
    if (!/(^|\.)inoreader\.com$/i.test(u.hostname) || u.searchParams.has("n")) return url;
    u.searchParams.set("n", String(n));
    return u.toString();
  } catch {
    return url;
  }
}

export async function fetchFeedText(url: string, timeoutMs: number = IMPORT_SETTINGS.fetchTimeoutMs, itemCount: number = IMPORT_SETTINGS.inoreaderItems): Promise<string> {
  const ctrl = new AbortController();
  const limit = Math.max(1000, Math.min(timeoutMs, IMPORT_SETTINGS.fetchTimeoutMs));
  const timer = setTimeout(() => ctrl.abort(), limit);
  try {
    const res = await fetch(withInoreaderItemCount(url, itemCount), {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "user-agent": USER_AGENT,
        accept: "application/rss+xml, application/atom+xml, application/feed+json, application/json, application/xml, text/xml;q=0.9, */*;q=0.5",
      },
      cache: "no-store",
    });
    if (!res.ok) {
      const hint =
        res.status === 404 ? " The feed address may be wrong, or the output feed was switched off in Inoreader." :
        res.status === 401 || res.status === 403 ? " The feed is not public; check the output feed settings in Inoreader." :
        res.status === 429 ? " The feed is rate-limiting requests; it will be retried at the next sync." : "";
      throw new Error(`HTTP ${res.status} ${res.statusText}.${hint}`);
    }
    return await readCapped(res, MAX_FEED_BYTES);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new Error(`Timed out after ${Math.round(limit / 1000)} s.`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ── Helpers ──────────────────────────────────────────────────

/**
 * Creates missing organizations and returns slug → id. For a known
 * organization (from src/config/organizations.ts; only those have a type)
 * the stored name, short name and type follow the built-in list, so a
 * corrected entry reaches rows created earlier. Names read from feeds don't
 * overwrite a stored name.
 */
export async function upsertOrganizations(jobs: NormalizedJob[]): Promise<Map<string, number>> {
  const bySlug = new Map<string, NormalizedJob["organization"]>();
  for (const j of jobs) if (j.organization) bySlug.set(j.organization.slug, j.organization);
  const map = new Map<string, number>();
  if (bySlug.size === 0) return map;
  const rows = [...bySlug.values()].map((o) => ({ slug: o!.slug, name: o!.name, short_name: o!.short, org_type: o!.type, website: o!.website }));
  await sql`insert into organizations ${sql(rows, "slug", "name", "short_name", "org_type", "website")}
    on conflict (slug) do update set
      website = coalesce(organizations.website, excluded.website),
      name = case when excluded.org_type is not null then excluded.name else organizations.name end,
      short_name = case when excluded.org_type is not null then excluded.short_name else organizations.short_name end,
      org_type = coalesce(excluded.org_type, organizations.org_type)`;
  const found = await sql<{ id: number; slug: string }[]>`select id, slug from organizations where slug = any(${[...bySlug.keys()]})`;
  for (const r of found) map.set(r.slug, Number(r.id));
  return map;
}

function dateOnly(d: Date | string | null): string | null {
  if (!d) return null;
  if (typeof d === "string") return d.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function sameTime(a: Date | null, b: Date | null) {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

function statusFor(deadline: string | null, today: string): "active" | "expired" {
  return deadline && deadline < today ? "expired" : "active";
}

// ── Holding new listings until their details are filled ──────

/** New listings from the import start held (not shown) until markListed releases them. */
const HOLD_NEW = true;
/** A held listing is shown after this long whatever happened, so nothing waits forever. */
const HOLD_MAX_HOURS = 6;

/**
 * Shows the held listings that are ready: complete from the feed (a place, or remote, and a
 * closing date), or whose employer page has been read and the AI asked where it could help (or
 * the page couldn't be read), or held for HOLD_MAX_HOURS; and always with an employer. Their listed_at is now, so alerts and
 * the weekly email pick them up as new from this moment. Returns how many were shown.
 */
export async function markListed(): Promise<number> {
  // A listing without an employer is not shown until one is found (the AI step, or a rule mapping its source):
  // it is held, and listed again once it has one.
  await sql`update jobs set held = true, updated_at = now() where status = 'active' and not held and not is_demo and organization_id is null`;
  const rows = await sql`
    update jobs set held = false, listed_at = now(), updated_at = now()
    where held and (
      status <> 'active'
      or organization_id is not null)
    and (
      status <> 'active'
      or ((country_code is not null or is_remote) and deadline is not null)
      or (page_checked_at is not null and (ai_checked_at is not null or ${!process.env.DEEPSEEK_API_KEY}
                                           or coalesce(page_result, '') in ('blocked', 'skipped', 'error')))
      or first_seen_at < now() - make_interval(hours => ${HOLD_MAX_HOURS}))
    returning id`;
  return rows.length;
}

// ── Main sync ────────────────────────────────────────────────

export async function runSync(trigger: SyncTrigger): Promise<SyncResult> {
  const started = Date.now();
  const isCli = trigger === "cli";
  const budget = timeBudgetMs(trigger);
  // Feeds and items stop early enough to leave time for the clean-up below.
  const workBudget = Number.isFinite(budget) ? Math.max(1_000, budget - CLEANUP_RESERVE_MS) : budget;
  const outOfTime = () => Date.now() - started > workBudget;
  let stoppedEarly = false;
  const holder = `${trigger}-${started}-${Math.random().toString(36).slice(2, 8)}`;
  // The scheduled import keeps DeepSeek's balance up to date for the admin page's warning (src/lib/ai-credit.ts).
  if (isCli) await checkDeepSeekBalance();

  // Runs the host stopped mid-way (time limit) never reached their final update.
  await sql`
    update sync_runs set status = 'failed', finished_at = coalesce(finished_at, now()),
      message = concat_ws(' ', message, 'The run did not finish (it was most likely stopped by the host''s time limit).')
    where status = 'running' and started_at < now() - make_interval(mins => ${STALE_RUN_MINUTES})`;

  const [run] = await sql<{ id: number }[]>`insert into sync_runs (trigger) values (${trigger}) returning id`;
  const runId = Number(run.id);

  const result: SyncResult = {
    runId, status: "success", feedsTotal: 0, feedsFailed: 0, itemsSeen: 0, created: 0, updated: 0,
    unchanged: 0, duplicates: 0, itemsFailed: 0, expired: 0, message: null, feeds: [],
  };

  if (!(await acquireLock("sync", holder, isCli ? LOCK_MINUTES.cli : LOCK_MINUTES.website))) {
    result.status = "skipped";
    result.message = "Another sync is already running; this one was skipped.";
    await sql`update sync_runs set status = 'skipped', finished_at = now(), message = ${result.message} where id = ${runId}`;
    return result;
  }

  const logs: ItemLog[] = [];
  const notes: string[] = [];
  try {
    await ensureEnvFeeds();
    const feeds = await sql<FeedRow[]>`
      select id, name, url, default_organization, content_policy,
             case when last_status = 'ok' then last_synced_at end as last_ok_at
        from feeds where is_active order by id`;
    result.feedsTotal = feeds.length;
    // What "since the last import" means for the catch-up read (mayHaveGap): the feed's own last good import; for a
    // feed never read before (a replacement for one that failed), the site's last good import from any feed; and
    // FEED_CATCH_UP_SINCE (an ISO date, the workflow's "catch_up_since") reaches further back once, after an outage.
    const [{ site_ok: siteLastOk }] = await sql<{ site_ok: Date | null }[]>`select max(last_synced_at) as site_ok from feeds where last_status = 'ok'`;
    const forcedRaw = Date.parse(process.env.FEED_CATCH_UP_SINCE ?? "");
    const forced = Number.isFinite(forcedRaw) ? new Date(forcedRaw) : null;
    const gapSince = (own: Date | null): Date | null => {
      const base = own ?? siteLastOk;
      return forced && (!base || forced < new Date(base)) ? forced : base;
    };
    const activeFeedIds = new Set(feeds.map((f) => Number(f.id)));
    if (feeds.length === 0) notes.push("No active feeds. Add one in Admin → Feeds or set INOREADER_FEED_URLS.");

    const today = openDayToday();

    for (const feed of feeds) {
      const feedId = Number(feed.id);
      if (outOfTime()) {
        stoppedEarly = true;
        result.feeds.push({ id: feedId, name: feed.name, status: "not_reached", items: 0, error: null });
        continue;
      }
      try {
        const body = await fetchFeedText(feed.url, Number.isFinite(workBudget) ? workBudget - (Date.now() - started) : undefined);
        let parsed = parseFeed(body);
        if (isSuspendedInoreaderFeed(parsed.items)) {
          throw new Error("Inoreader has suspended this feed: exporting RSS needs an active Inoreader Pro plan. Nothing was imported or removed.");
        }
        // More new items than one read reaches? Scheduled import: read further back once; warn if still short.
        if (isCli && mayHaveGap(parsed.items, IMPORT_SETTINGS.inoreaderItems, gapSince(feed.last_ok_at))) {
          try {
            parsed = parseFeed(await fetchFeedText(feed.url, undefined, IMPORT_SETTINGS.inoreaderCatchUpItems));
          } catch (e) {
            notes.push(`Feed "${feed.name}": reading further back failed (${(e as Error).message}); imported the first ${parsed.items.length}.`);
          }
          if (mayHaveGap(parsed.items, IMPORT_SETTINGS.inoreaderCatchUpItems, gapSince(feed.last_ok_at))) {
            const msg = `Feed "${feed.name}" had more new items since the last import than one import reads (${IMPORT_SETTINGS.inoreaderCatchUpItems}); some older ones may have been missed. Run the import more often or raise inoreaderCatchUpItems in src/config/import.ts.`;
            notes.push(msg);
            await recordOpsEvent("sync", msg).catch(() => {});
          } else {
            notes.push(`Feed "${feed.name}" had more than ${IMPORT_SETTINGS.inoreaderItems} new items since the last import; read further back (${parsed.items.length} items) so none were missed.`);
          }
        }
        let items = parsed.items.slice(0, IMPORT_SETTINGS.maxItemsPerFeed);
        result.itemsSeen += items.length;
        // Scheduled import only: board listings whose "Apply on the employer's website" link may be
        // followed (board-links.ts) get the employer's address, so they aren't skipped.
        if (isCli) {
          try {
            const b = await addEmployerLinksFromBoards(items, Date.now() + 4 * 60_000);
            items = b.items;
            if (b.found) notes.push(`${b.found} job-board items imported with the employer's own link found behind the board's apply link (${b.looked} looked up this run).`);
          } catch (e) {
            notes.push(`Employer links behind job boards were not looked up: ${(e as Error).message}`);
          }
        }

        // Normalise
        const ctx = { id: feedId, name: feed.name, defaultOrganization: feed.default_organization, contentPolicy: feed.content_policy };
        const jobs: NormalizedJob[] = [];
        const seenInFeed = new Set<string>();
        for (const item of items) {
          try {
            const job = normalizeItem(item, ctx);
            if (seenInFeed.has(job.urlHash)) continue; // same vacancy twice in one feed
            seenInFeed.add(job.urlHash);
            jobs.push(job);
          } catch (e) {
            const skipped = e instanceof ItemSkipped;
            if (!skipped) result.itemsFailed++;
            logs.push({ feed_id: feedId, job_id: null, outcome: skipped ? "skipped" : "failed", title: item.title?.slice(0, 300) || null, url: item.links[0] ?? null, message: (e as Error).message.slice(0, 500) });
          }
        }

        const orgIds = await upsertOrganizations(jobs);
        const hashes = jobs.map((j) => j.urlHash);
        const fps = jobs.map((j) => j.fingerprint).filter((f): f is string => !!f);
        const existing = await sql<ExistingJob[]>`
          select id, url_hash, fingerprint, status, primary_feed_id, category_locked, apply_host, apply_url, source_host, organization_id,
                 title, slug, country_code, city, location_text, is_remote, category, job_type, grade, reference,
                 languages, desirable_languages, min_experience_years,
                 summary, description_html, content_policy, published_at, deadline::text as deadline,
                 page_deadline::text as page_deadline, page_country_code, page_city, page_location_text,
                 page_job_type, page_grade, page_experience_years, page_languages, live_result, board_facts
          from jobs where url_hash = any(${hashes}) or (fingerprint is not null and fingerprint = any(${fps}))`;
        const byHash = new Map(existing.map((e) => [e.url_hash, e]));
        const byFp = new Map(existing.filter((e) => e.fingerprint).map((e) => [e.fingerprint!, e]));
        const sourcesForFeed = new Set(
          (await sql<{ job_id: number }[]>`select job_id from job_sources where feed_id = ${feedId} and job_id = any(${existing.map((e) => e.id)})`)
            .map((r) => Number(r.job_id)),
        );

        const touched: { job_id: number; feed_id: number; item_guid: string | null; item_url: string; source_title: string | null }[] = [];

        for (const feedJob of jobs) {
          if (outOfTime()) { stoppedEarly = true; break; }
          let j = feedJob;
          try {
            const orgId = j.organization ? orgIds.get(j.organization.slug) ?? null : null;
            let ex = byHash.get(j.urlHash);
            let matchedBy: "url" | "fingerprint" | null = ex ? "url" : null;
            if (!ex && j.fingerprint) {
              const cand = byFp.get(j.fingerprint);
              if (cand && (cand.source_host ?? cand.apply_host) !== j.sourceHost) { ex = cand; matchedBy = "fingerprint"; }
            }

            if (!ex) {
              const status = statusFor(j.deadline, today);
              const [row] = await sql<{ id: number }[]>`
                insert into jobs (slug, title, organization_id, primary_feed_id, country_code, city, location_text, is_remote,
                  category, job_type, grade, languages, desirable_languages, min_experience_years, reference, summary, description_html, content_policy, apply_url, apply_host,
                  source_host, url_hash, fingerprint, published_at, deadline, status, held)
                values (${j.slug}, ${j.title}, ${orgId}, ${feedId}, ${j.countryCode}, ${j.city}, ${j.locationText}, ${j.isRemote},
                  ${j.category}, ${j.jobType}, ${j.grade}, ${j.languages}, ${j.desirableLanguages}, ${j.minExperienceYears}, ${j.reference}, ${j.summary}, ${j.descriptionHtml}, ${j.contentPolicy},
                  ${j.applyUrl}, ${j.applyHost}, ${j.sourceHost}, ${j.urlHash}, ${j.fingerprint}, ${j.publishedAt}, ${j.deadline}, ${status}, ${HOLD_NEW})
                on conflict (url_hash) do nothing
                returning id`;
              if (!row) { result.unchanged++; continue; } // created concurrently; ignore
              const id = Number(row.id);
              byHash.set(j.urlHash, { id, url_hash: j.urlHash, fingerprint: j.fingerprint, status, primary_feed_id: feedId } as ExistingJob);
              if (j.fingerprint) byFp.set(j.fingerprint, { id, url_hash: j.urlHash, fingerprint: j.fingerprint, apply_host: j.applyHost, source_host: j.sourceHost } as ExistingJob);
              touched.push({ job_id: id, feed_id: feedId, item_guid: j.guid, item_url: j.applyUrl, source_title: j.sourceTitle });
              result.created++;
              logs.push({ feed_id: feedId, job_id: id, outcome: "created", title: j.title, url: j.applyUrl, message: status === "expired" ? "Imported as closed (deadline has passed)" : null });
              continue;
            }

            const id = Number(ex.id);
            j = withPageFacts(j, ex);
            touched.push({ job_id: id, feed_id: feedId, item_guid: j.guid, item_url: j.applyUrl, source_title: j.sourceTitle });

            // A listing whose feed was switched off (or removed) is taken over by the feed that still lists it.
            const isPrimary = ex.primary_feed_id === null || Number(ex.primary_feed_id) === feedId || !activeFeedIds.has(Number(ex.primary_feed_id));
            if (matchedBy === "fingerprint" && sourcesForFeed.has(id)) { result.unchanged++; continue; } // already merged earlier
            if (matchedBy === "fingerprint" || (!isPrimary && !sourcesForFeed.has(id))) {
              // The same vacancy reached us through another feed or another website.
              result.duplicates++;
              logs.push({ feed_id: feedId, job_id: id, outcome: "duplicate", title: j.title, url: j.applyUrl,
                message: matchedBy === "fingerprint" ? "Same title, organization and details as an existing listing on another website" : "Same vacancy link already imported from another feed" });
              // Prefer the employer's own website as the application link.
              if (matchedBy === "fingerprint" && orgId && knownOrgByHost(j.applyHost) && !knownOrgByHost(ex.apply_host)) {
                // Only the link changes; url_hash keeps identifying the listing so its own feed still updates it.
                await sql`update jobs set apply_url = ${j.applyUrl}, apply_host = ${j.applyHost}, updated_at = now() where id = ${id}`;
              }
              continue;
            }
            if (!isPrimary) { result.unchanged++; continue; }

            // Primary feed: refresh the listing if anything changed.
            const newStatus =
              ex.status === "removed" ? "removed" :
              // The employer's page said it is closed (recheckUndatedJobs): the feed carrying it again doesn't reopen it.
              ex.live_result === "closed" && ex.status !== "active" ? ex.status :
              ex.status === "active" ? statusFor(j.deadline, today) :
              (j.deadline === null || j.deadline >= today) ? "active" : ex.status;
            const category = ex.category_locked ? ex.category : j.category;
            // Keep an employer link merged in from another feed rather than switching back to a less direct one.
            const keepMerged = knownOrgByHost(ex.apply_host) && !knownOrgByHost(j.applyHost);
            const applyUrl = keepMerged ? ex.apply_url : j.applyUrl;
            const applyHost = keepMerged ? ex.apply_host : j.applyHost;
            const changed =
              ex.title !== j.title || ex.slug !== j.slug || (ex.organization_id === null ? null : Number(ex.organization_id)) !== orgId ||
              ex.country_code !== j.countryCode || ex.city !== j.city || ex.location_text !== j.locationText ||
              ex.is_remote !== j.isRemote || ex.category !== category || ex.job_type !== j.jobType || ex.grade !== j.grade ||
              ex.reference !== j.reference || (ex.languages ?? []).join() !== (j.languages ?? []).join() ||
              (ex.desirable_languages ?? []).join() !== (j.desirableLanguages ?? []).join() ||
              (ex.min_experience_years ?? null) !== j.minExperienceYears || ex.summary !== j.summary || ex.description_html !== j.descriptionHtml ||
              ex.content_policy !== j.contentPolicy || !sameTime(ex.published_at, j.publishedAt) ||
              dateOnly(ex.deadline) !== j.deadline || ex.status !== newStatus || ex.primary_feed_id === null ||
              ex.apply_url !== applyUrl || ex.source_host !== j.sourceHost;

            if (!changed) { result.unchanged++; continue; }
            await sql`
              update jobs set title = ${j.title}, slug = ${j.slug}, organization_id = coalesce(${orgId}, organization_id), primary_feed_id = ${feedId},
                country_code = ${j.countryCode}, city = ${j.city}, location_text = ${j.locationText}, is_remote = ${j.isRemote},
                category = ${category}, job_type = ${j.jobType}, grade = ${j.grade}, reference = ${j.reference},
                languages = ${j.languages}, desirable_languages = ${j.desirableLanguages}, min_experience_years = ${j.minExperienceYears},
                summary = ${j.summary}, description_html = ${j.descriptionHtml}, content_policy = ${j.contentPolicy},
                published_at = ${j.publishedAt}, deadline = ${j.deadline}, fingerprint = ${j.fingerprint},
                apply_url = ${applyUrl}, apply_host = ${applyHost}, source_host = ${j.sourceHost},
                status = ${newStatus}, updated_at = now()
              where id = ${id}`;
            result.updated++;
            const what = ex.status !== newStatus ? `Status ${ex.status} → ${newStatus}` : dateOnly(ex.deadline) !== j.deadline ? `Deadline ${dateOnly(ex.deadline) ?? "none"} → ${j.deadline ?? "none"}` : null;
            logs.push({ feed_id: feedId, job_id: id, outcome: "updated", title: j.title, url: j.applyUrl, message: what });
          } catch (e) {
            result.itemsFailed++;
            logs.push({ feed_id: feedId, job_id: null, outcome: "failed", title: j.title, url: j.applyUrl, message: (e as Error).message.slice(0, 500) });
          }
        }

        // Mark everything seen in this feed (keeps listings alive and records attribution).
        if (touched.length) {
          const ids = [...new Set(touched.map((t) => t.job_id))];
          await sql`update jobs set last_seen_at = now() where id = any(${ids})`;
          const uniqueTouched = [...new Map(touched.map((t) => [t.job_id, t])).values()];
          await sql`
            insert into job_sources ${sql(uniqueTouched, "job_id", "feed_id", "item_guid", "item_url", "source_title")}
            on conflict (job_id, feed_id) do update
              set last_seen_at = now(), item_url = excluded.item_url, item_guid = excluded.item_guid, source_title = excluded.source_title`;
        }

        await sql`
          update feeds set last_synced_at = now(), last_status = 'ok', last_error = null, last_item_count = ${items.length}, updated_at = now()
          where id = ${feedId}`;
        result.feeds.push({ id: feedId, name: feed.name, status: "ok", items: items.length, error: null });
      } catch (e) {
        result.feedsFailed++;
        const msg = e instanceof FeedParseError ? e.message : `Could not read the feed: ${(e as Error).message}`;
        result.feeds.push({ id: feedId, name: feed.name, status: "error", items: 0, error: msg.slice(0, 500) });
        logs.push({ feed_id: feedId, job_id: null, outcome: "feed_error", title: feed.name, url: feed.url.replace(/([?&](?:token|key|apikey|access_token)=)[^&]+/gi, "$1…"), message: msg.slice(0, 500) });
        await sql`update feeds set last_synced_at = now(), last_status = 'error', last_error = ${msg.slice(0, 1000)}, updated_at = now() where id = ${feedId}`;
      }
    }

    // Organization icons (a few per run). Only in the scheduled import: website-
    // triggered runs keep their few seconds for feeds and the clean-up.
    if (isCli) {
      try {
        await refreshOrgLogos(() => Number.POSITIVE_INFINITY);
      } catch (e) {
        notes.push(`Organization icons were not updated: ${(e as Error).message}`);
      }
    }

    // Scheduled import only: facts the feeds left out, from the employers' own vacancy pages.
    if (isCli && !stoppedEarly) {
      try {
        // Taleo pages (FAO, WHO, IAEA, NATO) were read before their hidden fields were (taleoText in
        // vacancy-page.ts): those still missing a closing date or a place are read once more.
        await sql`update jobs set page_checked_at = null, page_attempts = 0
                   where status = 'active' and not is_demo and apply_url ~* 'careersection/[^?]*jobdetail'
                     and (deadline is null or country_code is null) and page_checked_at < '2026-11-14T13:30:00Z'`;
        // Once: every open listing still missing a closing date or place is read again with the readers
        // added on 16 Nov 2026 (UN Careers, more Oracle links, Taleo date formats, page data, robots.txt per RFC 9309).
        await sql`update jobs set page_checked_at = null, page_attempts = 0
                   where status = 'active' and not is_demo
                     and (deadline is null or (country_code is null and coalesce(location_text, '') = ''))
                     and page_checked_at < '2026-11-16T03:00:00Z'`;
        // Once: open Workday listings without a grade are read again, now that the grade is taken from
        // Workday's own title ("Data Analyst, P2" at WFP, 21 Dec 2026).
        await sql`update jobs set page_checked_at = null, page_attempts = 0
                   where status = 'active' and not is_demo and grade is null
                     and apply_url ~* 'myworkday(jobs|site)\.com' and page_checked_at < '2026-12-21T12:00:00Z'`;
        const e = await enrichFromVacancyPages();
        if (e.checked) {
          const f = e.filled;
          notes.push(`Vacancy pages: ${e.checked} read (${e.withFacts} with facts, ${e.nothing} without, ${e.blocked} closed to robots, ${e.errors} unreachable${e.errorsBy && Object.keys(e.errorsBy).length ? ` [${Object.entries(e.errorsBy).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${n} × ${k}`).join("; ")}]` : ""}, ${e.skipped} not readable${e.rendered ? `; ${e.rendered} built with JavaScript read in a browser, ${e.renderedWithFacts} with facts` : ""}). Filled: ${f.deadline} closing dates, ${f.place} places, ${f.jobType} contract types, ${f.grade} grades, ${f.experience} experience, ${f.languages} languages.${e.ai.asked ? ` AI read ${e.ai.asked} pages: ${e.ai.filled} details filled, ${e.ai.rejected} answers rejected by the checks${e.ai.rejected ? ` (${Object.entries(e.ai.why).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} × ${k}`).join("; ")})` : ""}, ${e.ai.tokensIn + e.ai.tokensOut} tokens.` : ""}`);
        }
      } catch (e) {
        notes.push(`Vacancy pages were not read: ${(e as Error).message}`);
      }
    }
    // Scheduled import only: what the employer's page couldn't give, from the job board's listing the vacancy came through.
    if (isCli && !stoppedEarly) {
      try {
        const b = await fillFactsFromBoards(Date.now() + 5 * 60_000);
        const f = b.filled;
        if (b.read || f.deadline || f.grade || f.jobType || f.place) notes.push(`Board listings: ${b.read} read for facts (${b.withFacts} with facts). Filled: ${f.deadline} closing dates, ${f.grade} grades, ${f.jobType} contract types, ${f.place} places.`);
      } catch (e) {
        notes.push(`Facts from board listings were not read: ${(e as Error).message}`);
      }
    }
    if (isCli && !stoppedEarly) {
      try {
        const c = await recheckUndatedJobs();
        if (c.checked) notes.push(`Still open? ${c.checked} undated jobs checked on the employer's page: ${c.closed} closed and hidden, ${c.open} still open, ${c.unknown} couldn't be checked.`);
      } catch (e) {
        notes.push(`Undated jobs were not re-checked: ${(e as Error).message}`);
      }
    }

    if (stoppedEarly) notes.push("Stopped early to stay within the website's time limit; the remaining items will be imported by the next scheduled run.");

    // The site never links to a job board: a job that got in with a board's link (for example in
    // the minutes before a new board was recognised) is taken down, whatever brought it.
    await sql`
      update jobs set status = 'removed', removed_reason = 'Links to a job board, not the employer', updated_at = now()
      where status <> 'removed' and (apply_host = any(${LISTING_HOSTS}) or apply_host like any(${LISTING_HOSTS.map((h) => `%.${h}`)}))`;

    // A link only to a website's front page (an employer's home, another job board's home: "https://nato.int/",
    // "https://prosperglobal.org"): not the vacancy, so the listing is hidden (isBareFrontPage in apply-link.ts).
    {
      const bare = await sql<{ id: number; apply_url: string }[]>`
        select id::int, apply_url from jobs where status = 'active' and not is_demo and apply_url ~* '^https?://[^/?#]+/?$'`;
      const ids = bare.filter((b) => isBareFrontPage(b.apply_url)).map((b) => b.id);
      if (ids.length) {
        // Archived, not removed: a later feed item with the vacancy's own link brings it back.
        await sql`update jobs set status = 'archived', updated_at = now() where id = any(${ids})`;
        notes.push(`${ids.length} listings linking only to a website's front page taken down.`);
      }
    }
    // A title that names no vacancy ("{{pageTitle}}", "New Job"): hidden (isJunkTitle in title.ts; such items aren't imported any more).
    {
      const junk = (await sql<{ id: number; title: string }[]>`
        select id::int, title from jobs where status = 'active' and not is_demo
           and (title ~ '[{}]' or length(title) <= 24)`).filter((r) => isJunkTitle(r.title)).map((r) => r.id);
      if (junk.length) {
        await sql`update jobs set status = 'archived', updated_at = now() where id = any(${junk})`;
        notes.push(`${junk.length} listings whose title names no vacancy hidden.`);
      }
    }
    // A funder's programme page taken for the application link (a JICA-funded UN Volunteer post
    // linking to JICA's page about the scheme, see FUNDER_PAGES in employer-link.ts): not the employer's.
    await sql`
      update jobs set status = 'removed', removed_reason = 'Links to a funder page, not the vacancy', updated_at = now()
      where status = 'active' and (apply_host = 'jica.go.jp' or apply_host like '%.jica.go.jp')`;
    // The import's current rules again over every open listing (titles, employers, board text, grades,
    // places from the description), so a rule added later reaches what is already listed (src/lib/feeds/tidy.ts).
    try {
      const t = await tidyListings();
      const parts = [t.titles && `${t.titles} titles`, t.employers && `${t.employers} employers`, t.descriptions && `${t.descriptions} descriptions`, t.grades && `${t.grades} grades`, t.places && `${t.places} places`, t.links && `${t.links} application links`, t.deadlines && `${t.deadlines} closing dates`].filter(Boolean);
      if (parts.length) notes.push(`Tidied open listings: ${parts.join(", ")}.`);
    } catch (e) {
      notes.push(`Listings were not tidied: ${(e as Error).message}`);
    }
    // The same vacancy from the employer's feed and from a job board: one listing (src/lib/feeds/dedupe.ts).
    try {
      const dups = await removeDuplicateListings();
      if (dups) notes.push(`${dups} duplicate listings of the same vacancy taken down.`);
    } catch (e) {
      notes.push(`Duplicates were not checked: ${(e as Error).message}`);
    }
    // An organization on one site (KNOWN_ORGS' `site`): its listings that name no place are there.
    {
      // Its stored name may carry the short name too ("European Organization for Nuclear Research (CERN)"),
      // and "remote" may be unknown (null): both are read loosely here.
      const placeless = await sql<{ id: number; org: string; short: string | null }[]>`
        select j.id::int, o.name as org, o.short_name as short from jobs j join organizations o on o.id = j.organization_id
         where j.status = 'active' and j.country_code is null and coalesce(j.city, '') = '' and coalesce(j.location_text, '') = ''
           and coalesce(j.is_remote, false) = false`;
      let filled = 0;
      for (const r of placeless) {
        const k = knownOrgByName(r.org) ?? knownOrgByName(r.org.replace(/\s*\([^()]*\)\s*$/, "")) ?? knownOrgByName(r.short) ?? KNOWN_ORGS.find((o) => o.short && r.org.includes(`(${o.short})`));
        if (!k?.site) continue;
        await sql`update jobs set country_code = ${k.site.country}, city = ${k.site.city}, updated_at = now() where id = ${r.id}`;
        filled++;
      }
      if (filled) notes.push(`${filled} listings without a place placed at their organization's only site.`);
    }
    // An application link that is an article, not the vacancy (a page named by a sentence sharing no word
    // with the title, e.g. "/careers/using-ai-responsibly-undp-recruitment-and-selection"): taken down.
    {
      const rows = await sql<{ id: number; title: string; apply_url: string }[]>`select id::int, title, apply_url from jobs where status = 'active' and apply_url is not null`;
      const bad = rows.filter((r) => isArticleLink(r.apply_url, r.title)).map((r) => r.id);
      if (bad.length) {
        await sql`update jobs set status = 'removed', removed_reason = 'Apply link is an article, not the vacancy', updated_at = now() where id = any(${bad})`;
        notes.push(`${bad.length} listings whose apply link was an article, not the vacancy, taken down.`);
      }
    }
    // Placeholders a source puts where the place should be ("UNAVAILABLE, India"): no city rather than a wrong one.
    await sql`
      update jobs set city = null,
             location_text = nullif(btrim(regexp_replace(location_text, '^[[:space:]]*(unavailable|n/?a|tbd|tbc)[[:space:]]*,?[[:space:]]*', '', 'i')), ''),
             updated_at = now()
      where status = 'active' and city ~* '^[[:space:]]*(unavailable|n/?a|tbd|tbc)[[:space:]]*$'`;

    // Expire / archive / clean up
    const expired = await sql`
      update jobs set status = 'expired', updated_at = now()
      where status = 'active' and deadline is not null and deadline < (now() at time zone ${OPEN_DAY_ZONE})::date
      returning id`;
    const archived = await sql`
      update jobs set status = 'archived', updated_at = now()
      where status = 'active' and deadline is null
        and last_seen_at < now() - make_interval(days => ${IMPORT_SETTINGS.hideUndatedAfterDays})
      returning id`;
    result.expired = expired.length + archived.length;
    // The employer's page text is kept only while the vacancy is open (migration 028).
    if (await hasPageHtml()) await sql`update jobs set page_text = null, page_html = null where status <> 'active' and (page_text is not null or page_html is not null)`;
    else await sql`update jobs set page_text = null where status <> 'active' and page_text is not null`;
    // Posts whose own text says nationals of the duty-station country only (for "Hide local-only posts").
    try {
      const lo = await markLocalOnly();
      if (lo.national) notes.push(`${lo.national} of ${lo.checked} newly read listings say they are open only to nationals.`);
    } catch (e) {
      notes.push(`National posts were not checked: ${(e as Error).message}`);
    }
    // The lowest education each open listing asks for (cards' "Master's degree"), a few hundred a run.
    if (isCli) {
      try {
        const ed = await fillEducation(IMPORT_SETTINGS.educationPerRun);
        if (ed.checked || ed.failed) notes.push(`Education read for ${ed.checked} listings (${ed.found} state one)${ed.failed ? `; ${ed.failed} to retry` : ""}.`);
      } catch (e) {
        notes.push(`Education was not read: ${(e as Error).message}`);
      }
    }
    // New listings whose missing details have now been looked for are shown.
    const shown = await markListed();
    const stillHeld = (await sql<{ n: number }[]>`select count(*)::int as n from jobs where held and status = 'active'`)[0].n;
    if (shown || stillHeld) notes.push(`New listings: ${shown} shown once their details were looked for${stillHeld ? `, ${stillHeld} still being filled in (shown within ${HOLD_MAX_HOURS} hours at most)` : ""}.`);
    // Retention clean-up only in the scheduled import (every 2 hours), never
    // inside the website's 10-second limit.
    if (isCli) {
      const failed = await retentionCleanup();
      if (failed.length) {
        notes.push(`Clean-up of old records left for the next run: ${failed.join("; ")}.`);
        // Some of these are deletions the privacy policy promises: one that keeps failing must be seen on Admin → Overview.
        await recordOpsEvent("sync", `Clean-up of old records failed (retried next run): ${failed.join("; ")}`).catch(() => {});
      }
    }
  } catch (e) {
    result.status = "failed";
    notes.push(`Sync stopped: ${(e as Error).message}`);
  } finally {
    try {
      if (logs.length) {
        const rows = logs.map((l) => ({ run_id: runId, ...l }));
        for (let i = 0; i < rows.length; i += 500) {
          await sql`insert into sync_items ${sql(rows.slice(i, i + 500), "run_id", "feed_id", "job_id", "outcome", "title", "url", "message")}`;
        }
      }
    } catch (e) {
      notes.push(`Could not save item log: ${(e as Error).message}`);
    }
    if (result.status !== "failed") {
      if (result.feedsTotal > 0 && result.feedsFailed === result.feedsTotal) result.status = "failed";
      else if (result.feedsFailed > 0 || result.itemsFailed > 0 || stoppedEarly) result.status = "partial";
    }
    result.message = notes.join(" ") || null;
    await sql`
      update sync_runs set status = ${result.status}, finished_at = now(), feeds_total = ${result.feedsTotal},
        feeds_failed = ${result.feedsFailed}, items_seen = ${result.itemsSeen}, jobs_created = ${result.created},
        jobs_updated = ${result.updated}, jobs_unchanged = ${result.unchanged}, duplicates = ${result.duplicates},
        items_failed = ${result.itemsFailed}, jobs_expired = ${result.expired}, message = ${result.message}
      where id = ${runId}`;
    await releaseLock("sync", holder);
  }
  return result;
}

/** Deletes old listings, logs, analytics and unused organizations. */
/**
 * Each clean-up step runs on its own: a slow one (12-second query limit) is noted and retried
 * next run instead of failing the whole import after its work is done. Returns the failed steps.
 */
async function retentionCleanup(): Promise<string[]> {
  const failed: string[] = [];
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      failed.push(`${name} (${(e as Error).message.slice(0, 80)})`);
    }
  };
  // Old closed vacancies go in batches, so one run with many never hits the query limit.
  await step("old closed vacancies", async () => {
    for (let i = 0; i < 20; i++) {
      const gone = await sql`
        delete from jobs where id in (
          select id from jobs
          where status in ('expired', 'archived')
            and greatest(coalesce(deadline::timestamptz, last_seen_at), updated_at) < now() - make_interval(days => ${IMPORT_SETTINGS.deleteClosedAfterDays})
          limit 200)
        returning id`;
      if (gone.length < 200) break;
    }
  });
  await step("import logs", () => sql`delete from sync_items where created_at < now() - make_interval(days => ${IMPORT_SETTINGS.keepImportLogsDays})`);
  await step("import runs", () => sql`delete from sync_runs where started_at < now() - make_interval(days => ${IMPORT_SETTINGS.keepImportLogsDays * 3})`);
  await step("old visit counts", () => sql`delete from events where created_at < now() - make_interval(days => ${IMPORT_SETTINGS.keepAnalyticsDays})`);
  // Visits taken out as automated (migration 067) are kept no longer than the counts themselves.
  await step("old automated visits", () => sql`delete from events_excluded where created_at < now() - make_interval(days => ${IMPORT_SETTINGS.keepAnalyticsDays})`);
  // Privacy policy: a Microsoft click id kept with the visit counts becomes "present" after 90 days.
  await step("old click ids", () => reduceOldClickIds());
  // Organizations whose icon was blocked are kept, so the block survives while they have no listings.
  await step("organizations without listings", () => sql`delete from organizations o where not o.logo_blocked and not exists (select 1 from jobs j where j.organization_id = o.id)`);
  // Hashed abuse-protection keys are kept at most 24 hours.
  await step("abuse-protection keys", () => cleanupRateLimits());
  // Privacy policy: unconfirmed sign-ups and unsubscribed addresses go after 30 days.
  await step("stale sign-ups", () => purgeStaleSubscribers());
  // Errors marked as dealt with on Admin → Overview.
  await step("dealt-with errors", () => purgeOpsEvents());
  // The visits' connection codes, needed only to leave out the owner's visits that day (src/lib/analytics.ts).
  await step("connection codes", () => forgetOldNetworks());
  await step("old sign-in links", () => forgetExpiredSignInLinks());
  // Which vacancies paid alerts already listed: kept as long as the vacancy is open (a CV match can be one posted long ago).
  await step("closing reminders sent", () => sql`delete from alert_closing_sent where sent_at < now() - interval '60 days'`);
  await step("alert vacancies sent", () => sql`delete from alert_jobs_sent a where a.sent_at < now() - interval '120 days' and not exists (select 1 from jobs j where j.id = a.job_id and j.status = 'active')`);
  return failed;
}

/** Exposed for tests. */
export const _internal = { canonicalizeUrl };
