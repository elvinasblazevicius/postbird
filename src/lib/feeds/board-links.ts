/**
 * Some job boards publish, on each listing, an "Apply on the employer's website" link that
 * redirects straight to the employer's own vacancy, or put the employer's vacancy address on the
 * listing page itself, and allow robots to read it. For those boards the scheduled import looks
 * once per listing, so an item without an
 * employer link in the feed can still be imported with the employer's address (the board itself
 * is never linked or named). Boards that close their pages to robots (UNjobs) are not listed here.
 * The same listing pages also carry the vacancy's facts (a JobPosting record with the closing date, and
 * the employer's text with "Grade: … Type of Contract: … Duty Station: …"): for a vacancy still missing
 * them after its employer's page was tried (a recruitment system that turns robots away), they are read
 * once and kept like the employer page's facts (fillFactsFromBoards), the employer's page winning.
 * Results are kept in board_links, so each listing is looked up only once (a miss is retried after
 * a week). Scheduled import only: never in the website's few-second "Sync now".
 */
import { sql } from "@/lib/db";
import type { RawItem } from "./parse";
import { canonicalizeUrl, hostOf, isAggregatorUrl, isListingSite, sha256 } from "./url";
import { allowed, backOff, isBackedOff, loadBackoff } from "./enrich";
import { factsFromBoardPage, hasFacts, plausibleDeadline, type PageFacts } from "./vacancy-page";
import { isRemotePlace } from "./extract";
import type { RobotsRules } from "./robots";
import { IMPORT_SETTINGS } from "@/config/import";

/**
 * `applyUrl`: the board's apply link, which redirects to the employer. `fromPage`: the employer's
 * address read from the listing page (the board's listing is fetched, robots rules permitting).
 */
type Resolver = { host: RegExp } & ({ applyUrl: (listing: string) => string | null } | { fromPage: (html: string, listing: string) => string | null });

const NOT_A_VACANCY = /(^|\.)(facebook|twitter|x|linkedin|instagram|youtube|t|wa|whatsapp|google|googleapis|gstatic|cloudflare|schema|whed)\.(com|org|me|net)$|(^|\.)translate\.goog$/i;

/**
 * The outside address a listing page links to most often: boards repeat the employer's vacancy
 * link ("Apply", "Official requirements", …) while a home page, a document or a social profile
 * appears once. Kept only when it appears at least three times and names a page (not a site's
 * front page or a file).
 */
export function mostLinkedVacancy(html: string, listing: string): string | null {
  const own = hostOf(listing);
  const counts = new Map<string, number>();
  for (const m of html.matchAll(/href="(https?:\/\/[^"]+)"/gi)) {
    const url = m[1].replace(/&amp;/g, "&");
    let u: URL;
    try { u = new URL(url); } catch { continue; }
    const host = u.hostname.toLowerCase();
    if (host === own || host.endsWith(`.${own}`) || NOT_A_VACANCY.test(host) || isListingSite(hostOf(url)) || isAggregatorUrl(url)) continue;
    if (/\.(pdf|docx?|xlsx?|pptx?|zip)$/i.test(u.pathname)) continue;
    if (u.pathname.replace(/\/+$/, "") === "" && !u.search) continue;
    counts.set(url, (counts.get(url) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 3 ? best[0] : null;
}

export const BOARD_RESOLVERS: Resolver[] = [
  // UNjobnet: /jobs/detail/irc-employment-specialist-90553666 → /apply/90553666 (302 to the employer).
  // Its robots.txt closes only /jd/, /salaryscale/ and /go/ (checked again on every run).
  {
    host: /(^|\.)unjobnet\.org$/i,
    applyUrl: (u) => {
      const id = u.match(/\/jobs\/detail\/[^?#]*?-(\d{5,})(?:[/?#]|$)/)?.[1];
      return id ? `https://www.unjobnet.org/apply/${id}` : null;
    },
  },
  // UN Vacancies: each listing (/jobs/…) links several times to the employer's own vacancy. Its
  // robots.txt allows ordinary crawlers (it closes the site only to AI crawlers); only that link is used.
  { host: /(^|\.)unvacancies\.org$/i, fromPage: mostLinkedVacancy },
];

const MAX_PER_RUN = 200;
const DELAY_MS = 1_200;
const RETRY_MISS_DAYS = 7;

/** The board listing an item points to when it has no employer link of its own, and how to look behind it. */
export function boardListingOf(item: RawItem): { listing: string; apply: string; fromPage?: Extract<Resolver, { fromPage: unknown }>["fromPage"] } | null {
  if (item.links.some((l) => !isAggregatorUrl(l) && !isListingSite(hostOf(l)))) return null;
  for (const l of item.links) {
    const r = BOARD_RESOLVERS.find((x) => x.host.test(hostOf(l)));
    if (!r) continue;
    if ("fromPage" in r) {
      if (/^https?:\/\/[^/]+\/jobs\/[^/?#]+/i.test(l)) return { listing: l, apply: l, fromPage: r.fromPage };
      continue;
    }
    const apply = r.applyUrl(l);
    if (apply) return { listing: l, apply };
  }
  return null;
}

/** The employer's address read from a board's listing page (fetched once, robots rules permitting). */
async function readListing(listing: string, fromPage: (html: string, listing: string) => string | null, robots: Map<string, RobotsRules>): Promise<string | null | "busy"> {
  const html = await readBoardPage(listing, robots);
  return html === "busy" ? "busy" : html ? fromPage(html, listing) : null;
}

/** A board's listing page, robots rules permitting; null when it can't be read, "busy" when it answered 429. */
async function readBoardPage(listing: string, robots: Map<string, RobotsRules>): Promise<string | null | "busy"> {
  if (!(await allowed(listing, robots))) return null;
  try {
    const res = await fetch(listing, { signal: AbortSignal.timeout(15_000), headers: { "user-agent": IMPORT_SETTINGS.vacancyPages.userAgent, accept: "text/html" } });
    // "Too many requests": the board is left alone for some hours, as employer sites are (src/lib/feeds/enrich.ts).
    if (res.status === 429) { await res.body?.cancel().catch(() => {}); await backOff(hostOf(listing), "HTTP 429 (board listing)"); return "busy"; }
    if (!res.ok || !/html/i.test(res.headers.get("content-type") ?? "")) { await res.body?.cancel().catch(() => {}); return null; }
    return (await res.text()).slice(0, 3_000_000);
  } catch {
    return null;
  }
}

/** Where a board's apply link redirects: the employer's page, or null (no redirect, or to another board). */
async function lookBehind(apply: string, robots: Map<string, RobotsRules>): Promise<string | null> {
  if (!(await allowed(apply, robots))) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(apply, { redirect: "manual", signal: ctrl.signal, headers: { "user-agent": IMPORT_SETTINGS.vacancyPages.userAgent } });
    await res.body?.cancel().catch(() => {});
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) return null;
    const target = new URL(loc, apply).toString();
    const host = hostOf(target);
    return /^https?:/i.test(target) && !isListingSite(host) && !isAggregatorUrl(target) ? target : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Items whose only link is a supported board's listing get the employer's link put first (where
 * the import looks for it). Returns the items (changed copies where a link was found) and counts.
 */
export async function addEmployerLinksFromBoards(items: RawItem[], deadline: number): Promise<{ items: RawItem[]; found: number; looked: number }> {
  const wanted = items.map((it) => ({ it, b: boardListingOf(it) }));
  const listings = [...new Set(wanted.filter((w) => w.b).map((w) => w.b!.listing))];
  if (!listings.length || process.env.VITEST) return { items, found: 0, looked: 0 };

  const known = new Map<string, string | null>();
  for (const r of await sql<{ source_url: string; target_url: string | null; fresh: boolean }[]>`
    select source_url, target_url, (target_url is not null or checked_at > now() - make_interval(days => ${RETRY_MISS_DAYS})) as fresh
      from board_links where source_url = any(${listings})`) {
    if (r.fresh) known.set(r.source_url, r.target_url);
  }

  const robots = new Map<string, RobotsRules>();
  let looked = 0;
  for (const w of wanted) {
    if (!w.b || known.has(w.b.listing)) continue;
    if (looked >= MAX_PER_RUN || Date.now() > deadline) break;
    // A board that answered 429 is left alone for some hours (src/lib/feeds/enrich.ts), and nothing is recorded as a miss.
    if (isBackedOff(hostOf(w.b.listing))) continue;
    looked++;
    const got = w.b.fromPage ? await readListing(w.b.listing, w.b.fromPage, robots) : await lookBehind(w.b.apply, robots);
    if (got === "busy") continue;
    const target = got;
    known.set(w.b.listing, target);
    await sql`insert into board_links (source_url, target_url, checked_at) values (${w.b.listing}, ${target}, now())
      on conflict (source_url) do update set target_url = excluded.target_url, checked_at = now()`;
    await new Promise((res) => setTimeout(res, DELAY_MS));
  }

  let found = 0;
  const out = wanted.map(({ it, b }) => {
    const target = b ? known.get(b.listing) : null;
    if (!target) return it;
    found++;
    return { ...it, links: [target, ...it.links] };
  });
  return { items: out, found, looked };
}

// ── Facts from the boards' listing pages ─────────────────────

/** Listing pages read for facts per run (one at a time, DELAY_MS apart), and when a page that gave none is tried again. */
const FACTS_PER_RUN = 80;
const FACTS_RETRY_DAYS = 7;

/** The facts kept for a listing (as stored in board_links.facts and jobs.board_facts). */
export type BoardFacts = Omit<PageFacts, "via">;

const toStored = (f: PageFacts): BoardFacts => ({
  deadline: f.deadline, countryCode: f.countryCode, city: f.city, locationText: f.locationText?.slice(0, 200) ?? null,
  jobType: f.jobType, grade: f.grade, experienceYears: f.experienceYears, languages: f.languages,
});

type Gappy = {
  id: number; title: string; url_hash: string; deadline: string | null; country_code: string | null; location_text: string | null;
  job_type: string | null; grade: string | null; min_experience_years: number | null; languages: string[] | null; board_facts: BoardFacts | null;
};

/** What a listing's board facts would fill in a vacancy (only its empty fields). */
export function boardFill(job: Pick<Gappy, "deadline" | "country_code" | "location_text" | "job_type" | "grade" | "min_experience_years" | "languages">, f: BoardFacts, today = new Date()) {
  const deadline = !job.deadline ? plausibleDeadline(f.deadline, today) : null;
  const place = !job.country_code && !job.location_text && (f.countryCode || f.locationText) ? { countryCode: f.countryCode, city: f.city, locationText: f.locationText } : null;
  return {
    deadline,
    place,
    jobType: !job.job_type ? f.jobType : null,
    grade: !job.grade ? f.grade : null,
    experienceYears: job.min_experience_years == null ? f.experienceYears : null,
    languages: !job.languages?.length && f.languages?.length ? f.languages : null,
  };
}

/**
 * Open vacancies brought in through a board's listing that still lack a closing date, grade, contract
 * type or place once their employer's page has been tried (or while that website is backed off): the
 * listing's facts are read once (robots rules permitting, at a gentle pace) and fill only the empty
 * fields. Facts already read are applied on every run, so a re-import never loses them. Scheduled import only.
 */
export async function fillFactsFromBoards(deadlineAt: number): Promise<{ read: number; withFacts: number; filled: { deadline: number; grade: number; jobType: number; place: number } }> {
  const out = { read: 0, withFacts: 0, filled: { deadline: 0, grade: 0, jobType: 0, place: 0 } };
  if (process.env.VITEST) return out;
  await loadBackoff(); // boards that answered 429 in the last hours are skipped
  const links = await sql<{ source_url: string; target_url: string; facts: BoardFacts | null; due: boolean }[]>`
    select source_url, target_url, facts,
           (facts_checked_at is null or (facts is null and facts_checked_at < now() - make_interval(days => ${FACTS_RETRY_DAYS}))) as due
      from board_links where target_url is not null and checked_at > now() - interval '180 days'`;
  const byHash = new Map<string, (typeof links)[number]>();
  for (const l of links) { try { byHash.set(sha256(canonicalizeUrl(l.target_url)), l); } catch { /* a malformed address: skipped */ } }
  if (!byHash.size) return out;
  const jobs = await sql<Gappy[]>`
    select id::int as id, title, url_hash, deadline::text as deadline, country_code, location_text, job_type, grade,
           min_experience_years, languages, board_facts
      from jobs
     where status = 'active' and not is_demo and url_hash = any(${[...byHash.keys()]})
       and (deadline is null or grade is null or job_type is null or (country_code is null and coalesce(location_text, '') = '')
            or board_facts is null)
       -- The employer's page first: read, or tried and couldn't be (or not yet due because its website is backed off).
       and (page_checked_at is not null or first_seen_at < now() - interval '2 hours')
     order by first_seen_at desc`;
  const robots = new Map<string, RobotsRules>();
  for (const j of jobs) {
    const link = byHash.get(j.url_hash)!;
    let facts = link.facts;
    const missing = !j.deadline || !j.grade || !j.job_type || (!j.country_code && !j.location_text);
    if (link.due && missing && out.read < FACTS_PER_RUN && Date.now() < deadlineAt && !isBackedOff(hostOf(link.source_url)) && BOARD_RESOLVERS.some((r) => r.host.test(hostOf(link.source_url)))) {
      out.read++;
      const html = await readBoardPage(link.source_url, robots);
      // "Too many requests": not recorded as a page without facts, so it is tried again once the back-off ends.
      if (html === "busy") continue;
      const f = html ? factsFromBoardPage(j.title, html) : null;
      facts = f ? toStored(f) : null;
      if (facts) out.withFacts++;
      link.facts = facts;
      link.due = false;
      await sql`update board_links set facts = ${facts ? sql.json(facts) : null}, facts_checked_at = now() where source_url = ${link.source_url}`;
      await new Promise((res) => setTimeout(res, DELAY_MS));
    }
    if (!facts || !hasFacts({ ...facts })) continue;
    const fill = boardFill(j, facts);
    if (fill.deadline) out.filled.deadline++;
    if (fill.grade) out.filled.grade++;
    if (fill.jobType) out.filled.jobType++;
    if (fill.place) out.filled.place++;
    const changes = Boolean(fill.deadline || fill.grade || fill.jobType || fill.place || fill.experienceYears != null || fill.languages);
    if (!changes && JSON.stringify(j.board_facts) === JSON.stringify(facts)) continue;
    await sql`
      update jobs set board_facts = ${sql.json(facts)},
        deadline = coalesce(deadline, ${fill.deadline}::date),
        grade = coalesce(grade, ${fill.grade}), job_type = coalesce(job_type, ${fill.jobType}),
        country_code = case when country_code is null and location_text is null then ${fill.place?.countryCode ?? null} else country_code end,
        city = case when country_code is null and location_text is null then ${fill.place?.city ?? null} else city end,
        location_text = case when country_code is null and location_text is null then ${fill.place?.locationText ?? null} else location_text end,
        min_experience_years = coalesce(min_experience_years, ${fill.experienceYears}),
        languages = case when coalesce(cardinality(languages), 0) = 0 then ${fill.languages} else languages end,
        is_remote = case when ${Boolean(fill.place && isRemotePlace(fill.place.locationText))} then true else is_remote end,
        updated_at = case when ${changes} then now() else updated_at end
      where id = ${j.id}`;
  }
  return out;
}
