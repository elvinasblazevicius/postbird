/**
 * The import's current rules applied again to every open listing, on every scheduled import
 * (src/lib/feeds/sync.ts), so a rule added or improved later reaches the listings already on the site
 * without anyone running anything:
 *   - the title clean-up (codes, empty placeholders, the organization's name or a repeated place);
 *   - the employer, when a listing has none (or only an internal unit code) and its link, recruitment
 *     account or title names one; a known organization stored under a second spelling moves to its entry;
 *   - job-board text in descriptions (src/lib/board-text.ts);
 *   - grades in the import's form ("P4" → "P-4");
 *   - the place a listing's own description states, when it has none;
 *   - what is not a vacancy, or has no link to one, is taken down (status 'removed' with the reason,
 *     as for duplicates and job-board links; nothing is deleted): tenders, notices that a web page
 *     changed, employers outside the site's scope, standing rosters, links to a careers front page;
 *   - places that are not places ("Off Site", "Multiple Duty Station", a unit's name) are emptied, and a
 *     known town without a country gets its country;
 *   - languages a listing's stored text calls an asset or "to learn" move from required to desirable;
 *   - a listing filed under an employer its title starts with, on another employer's recruitment account,
 *     moves to that account's employer.
 * A listing's address (slug) never changes, so shared links keep working. `dryRun` reports only.
 */
import { sql } from "@/lib/db";
import { countryByCode } from "@/config/countries";
import { IMPORT_SETTINGS } from "@/config/import";
import { htmlToText } from "@/lib/text";
import { stripBoardText } from "@/lib/board-text";
import { factsFromPage } from "./vacancy-page";
import { endsWithHost, isGuideLink, isVacancyLink } from "./employer-link";
import { AMBIGUOUS_CITIES, certainPlace, detectGrade, detectLanguageRequirements, headquartersFromLink, isUnitCode, tidiedPlace, townFromWorkdayUrl, placeFromTitle, placeFromWorkdayUrl, knownOrgByAtsPath, knownOrgByHost, knownOrgByName, knownOrgFromTitle, normalizeGrade, orgFromTitleAndLink, stripEmptyFields, toOrgRef, unicefLinkPlace, withoutTrailingPlace } from "./extract";
import { cleanTitle, completeCutTitle, stripOrgFromTitle } from "./title";
import { closingAfterPublished, latestDayOf } from "./dates";

export type TidyResult = {
  checked: number; titles: number; employers: number; descriptions: number; grades: number; places: number; links: number; deadlines: number;
  /** Listings taken down as not a vacancy or without a link to one, and listed again once they have one. */
  removed: number; relisted: number;
  /** Listings whose languages moved from required to desirable. */
  languages: number;
  lines: string[];
};

/** Why a listing was taken down by tidyNonJobs (stored in removed_reason; the admin's listings page shows it). */
export const REMOVED = {
  tender: "A tender or supplier call, not a job",
  notice: "A notice that a web page changed, not a vacancy",
  scope: "Employer outside the site's scope",
  pool: "A standing roster or talent pool, not one vacancy",
  link: "No link to the vacancy itself",
} as const;

/**
 * Employers whose vacancy page can be built from the vacancy number the listing's text gives, used
 * when a copy's application link points elsewhere (a job board's copy whose only employer link was
 * WHO's diversity page, say): "Team Lead (Pharmacovigilance) (2604518)".
 */
const VACANCY_PAGES: { org: RegExp; onPage: RegExp; id: RegExp; url: (id: string) => string }[] = [
  {
    org: /^(world health organization|who)$/i,
    onPage: /careers\.who\.int\/careersection\/[^?]*jobdetail\.ftl\?(?:[^#]*&)?job=\d{6,8}/i,
    id: /\((\d{7})\)/,
    url: (id) => `https://careers.who.int/careersection/ex/jobdetail.ftl?job=${id}`,
  },
];

export async function tidyListings({ dryRun = false }: { dryRun?: boolean } = {}): Promise<TidyResult> {
  const out: TidyResult = { checked: 0, titles: 0, employers: 0, descriptions: 0, grades: 0, places: 0, links: 0, deadlines: 0, removed: 0, relisted: 0, languages: 0, lines: [] };
  await tidyApplyLinks(out, dryRun);
  await tidyNonJobs(out, dryRun);
  await tidyNotPlaces(out, dryRun);
  // Places first: a title's trailing place ("…, Maseru – Lesotho") is read before the title clean-up drops it.
  await tidyPlaces(out, dryRun);
  await tidyDeadlines(out, dryRun);
  await tidyTowns(out, dryRun);
  await tidyCountries(out, dryRun);
  await tidyMisfiledEmployers(out, dryRun);
  await tidyTitlesAndEmployers(out, dryRun);
  await tidyDescriptions(out, dryRun);
  await tidyGrades(out, dryRun);
  await tidyLanguages(out, dryRun);
  return out;
}

/**
 * Is this the title of a standing roster or talent pool? Only when the title says the listing IS one
 * (IMPORT_SETTINGS.standingPoolTitlePatterns: at its head, at its end or in brackets), never when a
 * job word follows the word ("Talent Pool Manager", "Roster Capacity Officer", "Programme Officer,
 * Roster of Experts Unit" are vacancies).
 */
export function isStandingPoolTitle(title: string): boolean {
  if (IMPORT_SETTINGS.standingPoolNotBefore.test(title)) return false;
  return IMPORT_SETTINGS.standingPoolTitlePatterns.some((re) => re.test(title));
}

type Listed = { title: string; apply_url: string | null; apply_host: string | null; notice: boolean; deadline: string | null; settled: boolean };

/**
 * Why an open listing is not a vacancy the site should list, or null. Pure, so it is unit-tested.
 * `notice`: its text starts with the feed reader's page-change notice. `settled`: the employer's
 * page has been looked at (or can't be), so a missing closing date is final.
 */
export function notAVacancy(j: Listed, today = new Date()): string | null {
  if (IMPORT_SETTINGS.skipTitlePatterns.some((re) => re.test(j.title))) return REMOVED.tender;
  if (j.notice) return REMOVED.notice;
  if (IMPORT_SETTINGS.excludedEmployerHosts.some((h) => endsWithHost((j.apply_host ?? "").toLowerCase().replace(/^www\./, ""), [h]))) return REMOVED.scope;
  if (!isVacancyLink(j.apply_url)) return REMOVED.link;
  if (isStandingPoolTitle(j.title) && j.settled) {
    const far = new Date(today.getTime() + IMPORT_SETTINGS.standingPoolMaxDays * 86_400_000).toISOString().slice(0, 10);
    if (!j.deadline || j.deadline > far) return REMOVED.pool;
  }
  return null;
}

/** Bumped when a tidy rule changes, so the passes that look only at rows changed since their last run look at every row once more. */
const TIDY_RULES = "2026-12-14";
type Marker = { rules: string; at: string };
async function markerOf(key: string): Promise<Marker | null> {
  const [row] = await sql<{ value: string }[]>`select value from settings where key = ${key}`;
  try { const m = row ? (JSON.parse(row.value) as Marker) : null; return m && m.rules === TIDY_RULES ? m : null; } catch { return null; }
}
async function setMarker(key: string, at: string): Promise<void> {
  await sql`insert into settings (key, value, updated_at) values (${key}, ${JSON.stringify({ rules: TIDY_RULES, at })}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

/**
 * Open listings that are not vacancies, or that have no link to the vacancy itself, are taken down:
 * rules added after a listing was imported reach it here (the import skips such items, but never
 * looked again at what it had already listed). A listing taken down for its link or as a standing
 * roster is listed again once the rule no longer applies to it (a better link, a nearer closing
 * date, a rule made narrower).
 */
async function tidyNonJobs(out: TidyResult, dryRun: boolean) {
  const settled = sql`(page_checked_at is not null and (coalesce(page_result, '') not in ('error', 'blocked') or page_attempts >= ${IMPORT_SETTINGS.vacancyPages.maxAttempts}))`;
  // Only the columns the rules read; whether the text starts with the feed reader's notice is asked of the database.
  const columns = sql`id::int, title, apply_url, apply_host, deadline::text as deadline, ${settled} as settled,
    coalesce(left(description_html, 400) ~* '^([[:space:]]|<[^>]+>)*Inoreader has detected a change', false) as notice`;
  const rows = await sql<({ id: number } & Listed)[]>`select ${columns} from jobs where status = 'active' and not is_demo`;
  for (const r of rows) {
    const why = notAVacancy(r);
    if (!why) continue;
    out.removed++;
    out.lines.push(`#${r.id}: taken down (${why}): "${r.title}"`);
    if (!dryRun) await sql`update jobs set status = 'removed', removed_reason = ${why}, updated_at = now() where id = ${r.id} and status = 'active'`;
  }
  // Listed again: taken down for its link or as a roster, and the rule no longer applies.
  const back = await sql<({ id: number } & Listed)[]>`
    select ${columns} from jobs
     where status = 'removed' and removed_reason = any(${[REMOVED.link, REMOVED.pool]}) and not is_demo
       and (deadline is null or deadline >= (now() at time zone 'utc')::date)`;
  for (const r of back) {
    if (notAVacancy(r)) continue;
    out.relisted++;
    out.lines.push(`#${r.id}: listed again (the reason it was taken down no longer applies): "${r.title}"`);
    if (!dryRun) await sql`update jobs set status = 'active', removed_reason = null, updated_at = now() where id = ${r.id}`;
  }
  // The feed reader's own notice is never shown, whatever the listing's state. Once: the import no longer lets it in.
  if (!dryRun && !(await markerOf("tidy_notice_cleaned"))) {
    await sql`
      update jobs set description_html = nullif(btrim(regexp_replace(description_html, '(<p[^>]*>)?[[:space:]]*Inoreader has detected a change[^<.]*[.]?[[:space:]]*(</p>)?', '', 'gi')), ''),
             summary = nullif(btrim(regexp_replace(coalesce(summary, ''), 'Inoreader has detected a change[^.]*[.]?[[:space:]]*', '', 'gi')), '')
       where description_html ~* 'Inoreader has detected a change' or summary ~* 'Inoreader has detected a change'`;
    await setMarker("tidy_notice_cleaned", new Date().toISOString());
  }
}

/**
 * Places that are not places: "Off Site" (PAHO), "Multiple Duty Station" (INTERPOL), "Various
 * Locations" (FAO), a unit's name ("Business Analysis Team, SGIS", IAEA): see tidiedPlace. The
 * page's own copy of the place is emptied with it, so a later import doesn't bring it back.
 */
async function tidyNotPlaces(out: TidyResult, dryRun: boolean) {
  type Row = { id: number; apply_url: string | null; country_code: string | null; city: string | null; location_text: string | null; is_remote: boolean | null; page_country_code: string | null; page_city: string | null; page_location_text: string | null };
  const rows = await sql<Row[]>`
    select id::int, apply_url, country_code, city, location_text, is_remote, page_country_code, page_city, page_location_text from jobs
     where status = 'active' and not is_demo
       and (coalesce(city, '') <> '' or coalesce(location_text, '') <> '' or coalesce(page_city, '') <> '' or coalesce(page_location_text, '') <> '' or apply_url like 'https://jobs.unicef.org/%')`;
  for (const r of rows) {
    // UNICEF: remote work for one country posted by an office in another (see unicefLinkPlace; the import does the same).
    const unicef = unicefLinkPlace(r.apply_url);
    const wrongOffice = Boolean(unicef?.remote && unicef.conflict && r.country_code && unicef.officeCountries.includes(r.country_code));
    const none = { city: null, location_text: null, country_code: null, emptied: true };
    const fix = wrongOffice ? none : tidiedPlace(r);
    // The page's own copy (it fills the place when the feed gives none) by the same rule.
    const pageNow = { city: r.page_city, location_text: r.page_location_text, country_code: r.page_country_code };
    const pageFix = wrongOffice && (r.page_city || r.page_location_text || r.page_country_code) ? none : tidiedPlace(pageNow);
    if (!fix && !pageFix) {
      if (unicef?.remote && r.is_remote !== true && !dryRun) await sql`update jobs set is_remote = true, updated_at = now() where id = ${r.id}`;
      continue;
    }
    const to = fix ?? { city: r.city, location_text: r.location_text, country_code: r.country_code };
    const pageTo = pageFix ?? pageNow;
    if (fix) {
      out.places++;
      out.lines.push(`#${r.id}: not a place: "${[r.city, r.location_text, r.country_code].filter(Boolean).join(" | ")}" → "${[to.city, to.location_text, to.country_code].filter(Boolean).join(" | ") || "not stated"}"`);
    }
    if (dryRun) continue;
    await sql`
      update jobs set city = ${to.city}, location_text = ${to.location_text}, country_code = ${to.country_code},
             page_city = ${pageTo.city}, page_location_text = ${pageTo.location_text}, page_country_code = ${pageTo.country_code},
             is_remote = case when ${wrongOffice} then true else is_remote end, updated_at = now()
       where id = ${r.id}`;
  }
}

/**
 * A town the listing names without its country ("Naqoura", "Trieste"): the country, when the stored
 * place is certain (certainPlace: whole place names, one country, no town several countries share).
 * And an address its employer places at headquarters (HEADQUARTERS_LINKS; the import does the same),
 * for a listing with no place.
 */
async function tidyCountries(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; title: string; city: string | null; location_text: string | null }[]>`
    select id::int, title, city, location_text from jobs
     where status = 'active' and not is_demo and country_code is null and (coalesce(city, '') <> '' or coalesce(location_text, '') <> '')`;
  for (const r of rows) {
    const stored = r.location_text || r.city || "";
    const place = certainPlace(stored);
    if (!place) continue;
    out.places++;
    out.lines.push(`#${r.id}: country ${place.countryCode} for "${stored}"`);
    if (!dryRun) await sql`update jobs set country_code = ${place.countryCode}, city = coalesce(nullif(city, ''), ${place.city}), updated_at = now() where id = ${r.id}`;
  }
  const unplaced = await sql<{ id: number; apply_url: string }[]>`
    select id::int, apply_url from jobs
     where status = 'active' and not is_demo and country_code is null and coalesce(city, '') = '' and coalesce(location_text, '') = ''
       and coalesce(is_remote, false) = false and apply_url is not null`;
  for (const r of unplaced) {
    const hq = headquartersFromLink(r.apply_url);
    if (!hq) continue;
    out.places++;
    out.lines.push(`#${r.id}: ${hq.city} (the address says headquarters)`);
    if (!dryRun) await sql`update jobs set country_code = ${hq.country}, city = ${hq.city}, location_text = ${`${hq.city}, ${countryByCode(hq.country)?.name ?? hq.country}`}, updated_at = now() where id = ${r.id}`;
  }
}

/**
 * The employer a listing should be filed under when it is filed under the employer its title names
 * while its link is on another employer's recruitment account: World Vision's "Global Fund Grant
 * Finance Manager" (a post on a Global Fund grant) on worldvision.wd1.myworkdayjobs.com, filed under
 * The Global Fund. Only with that evidence: the address's own title must start or end with the name
 * of the employer the listing is filed under. The title gets its first words back when the address
 * spells them. Null otherwise (a feed's own employer, or a label, is not second-guessed). Pure.
 */
export function employerFromAccount(title: string, applyUrl: string | null, orgName: string | null, orgShort: string | null): { org: string; title: string } | null {
  const account = knownOrgByAtsPath(applyUrl ?? "");
  const current = knownOrgByName(orgName) ?? knownOrgByName(orgShort);
  if (!account || !current || account.name === current.name) return null;
  // "…/Global-Fund-Grant-Finance-Manager_JR54024-1": the title as the employer wrote it.
  const slug = (() => { try { return decodeURIComponent(new URL(applyUrl!).pathname.split("/").pop() ?? ""); } catch { return ""; } })()
    .replace(/_[A-Za-z]*-?\d[\w-]*$/, "").replace(/-+/g, " ").trim();
  const fold = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const names = [current.name, current.short, ...(current.aliases ?? [])].filter((n): n is string => !!n).sort((a, b) => b.length - a.length);
  const s = ` ${fold(slug)} `;
  const named = names.find((n) => s.startsWith(` ${fold(n)} `) || s.endsWith(` ${fold(n)} `));
  if (!named) return null;
  const lead = names.find((n) => fold(slug) === `${fold(n)} ${fold(title)}`);
  return { org: account.name, title: lead && !fold(title).startsWith(fold(lead)) ? `${lead.replace(/^The\s+/i, "")} ${title}` : title };
}

/**
 * Listings the import no longer refreshes (their item has left the feed): the import itself files a
 * listing under its recruitment account before the name its title starts with, so one still in a
 * feed is corrected there, and the two never undo each other.
 */
async function tidyMisfiledEmployers(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; title: string; apply_url: string | null; org_name: string | null; org_short: string | null }[]>`
    select j.id::int, j.title, j.apply_url, o.name as org_name, o.short_name as org_short
      from jobs j join organizations o on o.id = j.organization_id
     where j.status = 'active' and not j.is_demo and j.last_seen_at < now() - interval '1 day'
       and j.apply_url ~* '(myworkdayjobs|myworkdaysite|smartrecruiters|workable|jobvite)[.]com/'`;
  for (const r of rows) {
    const fix = employerFromAccount(r.title, r.apply_url, r.org_name, r.org_short);
    if (!fix) continue;
    const ref = toOrgRef(fix.org);
    out.employers++;
    out.lines.push(`#${r.id}: "${r.title}" [${r.org_name}] → "${fix.title}" [organization: ${ref.name}]`);
    if (dryRun) continue;
    await sql`insert into organizations (slug, name, short_name, org_type, website)
      values (${ref.slug}, ${ref.name}, ${ref.short}, ${ref.type}, ${ref.website}) on conflict (slug) do nothing`;
    await sql`update jobs set organization_id = (select id from organizations where slug = ${ref.slug}), title = ${fix.title}, updated_at = now() where id = ${r.id}`;
  }
}

/**
 * The languages of `stored` that the listing's own texts call desirable (an asset, an advantage, "to
 * learn") and none of them calls required. A language the texts don't mention is not in the answer:
 * what is stored as required stays required unless the advert itself says otherwise of THAT language.
 */
export function languagesToDowngrade(stored: string[], texts: string[]): string[] {
  const read = texts.filter((t) => t.trim()).map((t) => detectLanguageRequirements(t));
  const required = new Set(read.flatMap((x) => x.required ?? []));
  const desirable = new Set(read.flatMap((x) => x.desirable ?? []));
  return stored.filter((l) => desirable.has(l) && !required.has(l));
}

/**
 * Languages stored as required that the listing's own stored text (its description and the employer's
 * page text) calls an asset, desirable or "to learn": moved to the desirable ones, here and in the
 * page's own copy. Only listings changed since this pass last ran are read (their texts are large).
 */
async function tidyLanguages(out: TidyResult, dryRun: boolean) {
  const marker = await markerOf("tidy_languages");
  const [{ now }] = await sql<{ now: Date }[]>`select now() as now`;
  const rows = await sql<{ id: number; languages: string[]; desirable_languages: string[] | null; page_languages: string[] | null; description_html: string | null; page_text: string | null }[]>`
    select id::int, languages, desirable_languages, page_languages, description_html, page_text from jobs
     where status = 'active' and not is_demo and coalesce(cardinality(languages), 0) > 0
       and (description_html is not null or page_text is not null)
       ${marker ? sql`and updated_at > ${marker.at}` : sql``}`;
  for (const r of rows) {
    const moved = languagesToDowngrade(r.languages, [htmlToText(r.description_html ?? ""), r.page_text ?? ""]);
    if (!moved.length) continue;
    const languages = r.languages.filter((l) => !moved.includes(l));
    const desirableNow = [...new Set([...(r.desirable_languages ?? []), ...moved])].sort();
    const pageLanguages = (r.page_languages ?? []).filter((l) => !moved.includes(l));
    out.languages++;
    out.lines.push(`#${r.id}: ${moved.join(", ")} desirable, not required`);
    if (!dryRun) await sql`update jobs set languages = ${languages.length ? languages : null}, desirable_languages = ${desirableNow},
      page_languages = ${pageLanguages.length ? pageLanguages : null}, updated_at = now() where id = ${r.id}`;
  }
  if (!dryRun) await setMarker("tidy_languages", now.toISOString());
}

/** Employers named at the start of their own titles, whatever site the listing came from. */
const TITLE_EMPLOYERS = [{ re: /^UN Women\b/, name: "UN Women" }, { re: /^UN-Habitat\b/i, name: "UN-Habitat" }];
/** Titles an earlier tidy-up cut short ("UN-Habitat Intern" stored as "Habitat Intern" under the UN): restored first. */
const restoreTitle = (title: string, org: string | null) =>
  /^United Nations Secretariat$/i.test(org ?? "") && /^Habitat\s/.test(title) ? `UN-${title}` : title;

async function tidyTitlesAndEmployers(out: TidyResult, dryRun: boolean) {
  const jobs = await sql<{ id: number; title: string; apply_url: string | null; apply_host: string | null; org_name: string | null; org_short: string | null; org_slug: string | null }[]>`
    select j.id::int, j.title, j.apply_url, j.apply_host, o.name as org_name, o.short_name as org_short, o.slug as org_slug
      from jobs j left join organizations o on o.id = j.organization_id
     where j.status = 'active' and not j.is_demo`;
  out.checked = jobs.length;
  const orgSlugs = new Set((await sql<{ slug: string }[]>`select slug from organizations`).map((r) => r.slug));
  for (const j of jobs) {
    const restored = restoreTitle(j.title, j.org_name);
    if (restored !== j.title) j.title = restored;
    // A known organization stored twice under different spellings: the listing moves to the known
    // organization's entry, only when that entry exists (an organization stored once keeps its page).
    // A title that opens with its employer's name, filed under another (UN Women's posts on the UN's site).
    const titled = TITLE_EMPLOYERS.find((t) => t.re.test(j.title.replace(/^Women\s+(?=UN Women\b)/, "")));
    const retitled = titled && j.org_name !== titled.name ? toOrgRef(titled.name) : null;
    const canonical = retitled ?? (j.org_name && knownOrgByName(j.org_name) ? toOrgRef(j.org_name) : null);
    const misfiled = Boolean(retitled) || Boolean(canonical && j.org_slug && canonical.slug !== j.org_slug && orgSlugs.has(canonical.slug));
    // An employer's internal unit stored as the organization ("AF_COD Democratic Republic of Congo"): found again, or none.
    const replace = misfiled || Boolean(j.org_name && isUnitCode(j.org_name));
    const current = replace ? null : j.org_name;
    const found = misfiled ? knownOrgByName(canonical!.name) : current
      ? undefined
      : knownOrgByHost(j.apply_host ?? "") ?? knownOrgByAtsPath(j.apply_url ?? "") ?? knownOrgFromTitle(j.title);
    const named = !found && !current ? orgFromTitleAndLink(j.title, j.apply_url) : null;
    const orgRef = found ? toOrgRef(found.name) : named ? toOrgRef(named) : null;
    const orgName = current ?? orgRef?.name ?? null;
    const known = orgName ? knownOrgByName(orgName) : undefined;
    const bracketed = orgName?.match(/\(([A-Z][A-Za-z0-9&-]{1,9})\)\s*$/)?.[1];
    const names = [orgName, j.org_short, orgRef?.short, known?.short, bracketed, ...(known?.aliases ?? [])];
    const title = completeCutTitle(withoutTrailingPlace(orgName ? stripOrgFromTitle(cleanTitle(j.title), names) : cleanTitle(j.title)), j.apply_url);
    const newOrg = orgRef && orgRef.slug !== j.org_slug ? orgRef : null;
    if (title === j.title && !newOrg && !replace) continue;
    if (title !== j.title) out.titles++;
    if (newOrg) out.employers++;
    out.lines.push(`#${j.id}: "${j.title}" → "${title}"${newOrg ? ` [organization: ${newOrg.name}]` : ""}`);
    if (dryRun) continue;
    let orgId: number | null = null;
    if (newOrg) {
      await sql`insert into organizations (slug, name, short_name, org_type, website)
        values (${newOrg.slug}, ${newOrg.name}, ${newOrg.short}, ${newOrg.type}, ${newOrg.website}) on conflict (slug) do nothing`;
      const [o] = await sql<{ id: number }[]>`select id::int from organizations where slug = ${newOrg.slug}`;
      orgId = o?.id ?? null;
    }
    await sql`update jobs set title = ${title},
      organization_id = ${replace ? sql`${orgId}` : sql`coalesce(organization_id, ${orgId})`}, updated_at = now() where id = ${j.id}`;
  }
}

async function tidyDescriptions(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; description_html: string }[]>`
    select id::int, description_html from jobs where status = 'active' and description_html is not null
       and description_html ~* '(unjobnet|untalent|impactpool|unjobs[.]org|reliefweb|email.{0,10}protected|no longer open|show advice for this position|:[[:space:]]*(</[a-z]+>)?[[:space:]]*(undefined|null|NaN)[[:space:]]*<)'`;
  for (const r of rows) {
    // Also a field the source's template left empty ("Staffing Exercise : undefined").
    const clean = stripEmptyFields(stripBoardText(r.description_html));
    if (clean === r.description_html) continue;
    out.descriptions++;
    if (!dryRun) await sql`update jobs set description_html = ${clean || null}, updated_at = now() where id = ${r.id}`;
  }
}

async function tidyGrades(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; grade: string }[]>`select id::int, grade from jobs where status = 'active' and grade is not null`;
  for (const r of rows) {
    const g = normalizeGrade(r.grade);
    if (g === r.grade) continue;
    out.grades++;
    out.lines.push(`#${r.id}: grade "${r.grade}" → "${g}"`);
    if (!dryRun) await sql`update jobs set grade = ${g}, updated_at = now() where id = ${r.id}`;
  }
  // A grade the title states and no one read ("IT Operations Assistant G5, Dushanbe", WFP).
  const ungraded = await sql<{ id: number; title: string }[]>`select id::int, title from jobs where status = 'active' and not is_demo and grade is null`;
  for (const r of ungraded) {
    const g = detectGrade(r.title, null);
    if (!g) continue;
    out.grades++;
    out.lines.push(`#${r.id}: grade ${g} (from the title)`);
    if (!dryRun) await sql`update jobs set grade = ${g}, updated_at = now() where id = ${r.id}`;
  }
}

/**
 * Towns Workday puts in the vacancy link ("…/job/Phnom-Srok--Cambodia/…"), for listings that have a
 * country but no town, so an employer's posts in several towns can be told apart.
 */
async function tidyTowns(out: TidyResult, dryRun: boolean) {
  // No place at all: the one Workday writes in the job's address ("…/job/Bukavu-Democratic-Republic-of-the-Congo/…").
  const unplaced = await sql<{ id: number; apply_url: string }[]>`
    select id::int, apply_url from jobs
     where status = 'active' and not is_demo and country_code is null and coalesce(location_text, '') = ''
       and apply_url ~* 'myworkday(jobs|site)[.]com/.*/job/'`;
  for (const r of unplaced) {
    const p = placeFromWorkdayUrl(r.apply_url);
    if (!p) continue;
    out.places++;
    out.lines.push(`#${r.id}: place "${p.locationText}" (from the Workday address)`);
    if (!dryRun) await sql`update jobs set country_code = ${p.countryCode}, city = ${p.city}, location_text = ${p.locationText}, updated_at = now() where id = ${r.id}`;
  }
  // A place an earlier rule read from Workday's long country name with its tail left in
  // ("Juba Sudan Republic of South, South Sudan"): read again from the address.
  const residue = await sql<{ id: number; apply_url: string; location_text: string }[]>`
    select id::int, apply_url, location_text from jobs
     where status = 'active' and not is_demo and apply_url ~* 'myworkday(jobs|site)[.]com/.*/job/'
       and location_text ~* '(republic of|the democratic|the federal|rep ?of?)[ ,]'`;
  for (const r of residue) {
    const p = placeFromWorkdayUrl(r.apply_url);
    if (!p || p.locationText === r.location_text || !p.city) continue;
    out.places++;
    out.lines.push(`#${r.id}: place "${r.location_text}" → "${p.locationText}"`);
    if (!dryRun) await sql`update jobs set country_code = ${p.countryCode}, city = ${p.city}, location_text = ${p.locationText}, updated_at = now() where id = ${r.id}`;
  }
  // A town the title names ("…, Geneva, Switzerland, 7 months"), when it is in the listing's own country.
  const titled = await sql<{ id: number; title: string; country_code: string }[]>`
    select id::int, title, country_code from jobs
     where status = 'active' and not is_demo and country_code is not null and coalesce(city, '') = ''`;
  for (const r of titled) {
    const p = placeFromTitle(r.title);
    if (!p?.city || p.countryCode !== r.country_code || AMBIGUOUS_CITIES.test(p.city)) continue;
    out.places++;
    out.lines.push(`#${r.id}: town "${p.city}" (from the title)`);
    if (!dryRun) await sql`update jobs set city = ${p.city}, updated_at = now() where id = ${r.id}`;
  }
  const rows = await sql<{ id: number; apply_url: string; country_code: string }[]>`
    select id::int, apply_url, country_code from jobs
     where status = 'active' and not is_demo and country_code is not null and coalesce(city, '') = ''
       and apply_url ~* 'myworkdayjobs[.]com/.*/job/'`;
  for (const r of rows) {
    // The same rule the import applies (townFromWorkdayUrl): a plain town name only.
    const town = townFromWorkdayUrl(r.apply_url, r.country_code);
    if (!town) continue;
    out.places++;
    out.lines.push(`#${r.id}: town "${town}"`);
    if (!dryRun) await sql`update jobs set city = ${town}, updated_at = now() where id = ${r.id}`;
  }
}

/**
 * Closing dates the listing's own description states ("Closing Date: Dec 3, 2026"), for listings without
 * one. Only a date the label rules attribute with certainty (read line by line: never the date under a
 * "Posted" or "Date of issue" label, nor one from a row of labels over a row of dates), still to come,
 * within a year, and strictly after the day the vacancy was published or first seen in any time zone
 * (closingAfterPublished): a date on that day may be the posting date. Anything less certain writes
 * nothing, neither the closing date nor the page's copy of it (which later imports would keep).
 */
async function tidyDeadlines(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; title: string; apply_url: string | null; description_html: string; seen: Date }[]>`
    select id::int, title, apply_url, description_html, coalesce(published_at, first_seen_at) as seen from jobs
     where status = 'active' and not is_demo and deadline is null and description_html is not null`;
  const today = new Date().toISOString().slice(0, 10);
  const yearOut = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  for (const r of rows) {
    const d = closingAfterPublished(factsFromPage(r.title, r.apply_url ?? "", r.description_html)?.deadline ?? null, latestDayOf(r.seen));
    // Only a date still to come and within a year (not a contract end date read by mistake).
    if (!d || d < today || d > yearOut) continue;
    out.deadlines++;
    out.lines.push(`#${r.id}: closing date ${d}`);
    // Kept as a page fact too, which the import falls back on, so the next import doesn't empty it again.
    if (!dryRun) await sql`update jobs set deadline = ${d}, page_deadline = coalesce(page_deadline, ${d}), updated_at = now() where id = ${r.id}`;
  }
}

async function tidyPlaces(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; title: string; apply_url: string | null; description_html: string | null }[]>`
    select id::int, title, apply_url, description_html from jobs
     where status = 'active' and not is_demo and country_code is null and coalesce(city, '') = '' and coalesce(location_text, '') = ''
       and coalesce(is_remote, false) = false`;
  for (const r of rows) {
    // The description's labelled place ("Duty station: …"), else the place the title ends with.
    const fromText = r.description_html ? factsFromPage(r.title, r.apply_url ?? "", r.description_html) : null;
    const f = fromText && (fromText.countryCode || fromText.locationText) ? fromText : placeFromTitle(r.title);
    if (!f || (!f.countryCode && !f.locationText)) continue;
    // A city name found in several countries ("Valencia", Spain or Venezuela) counts only when the text names that country too.
    if (f.city && AMBIGUOUS_CITIES.test(f.city) && f.countryCode) {
      const name = countryByCode(f.countryCode)?.name ?? "";
      if (!name || !new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(`${r.title} ${r.description_html ?? ""}`)) continue;
    }
    out.places++;
    out.lines.push(`#${r.id}: place "${[f.city, f.countryCode, f.locationText].filter(Boolean).join(" | ")}"`);
    if (!dryRun) await sql`update jobs set country_code = ${f.countryCode ?? null}, city = ${f.city ?? null}, location_text = ${f.locationText ?? null}, updated_at = now() where id = ${r.id}`;
  }
}

/** An organization's stored website as a full address ("icrc.org" → "https://icrc.org/"), or null. */
const siteUrl = (w: string | null) => {
  if (!w) return null;
  try { return new URL(/^https?:\/\//i.test(w) ? w : `https://${w}`).toString(); } catch { return null; }
};

/** Employers' job-search pages, for a listing whose only link is a page about recruitment (a guide, "diversity and inclusion"). */
const CAREERS_HOMES: [RegExp, string][] = [
  [/^(world health organization|who)$/i, "https://careers.who.int/careersection/ex/jobsearch.ftl"],
  [/^(international organization for migration|iom)$/i, "https://www.iom.int/careers"],
  [/^(european investment bank|eib)$/i, "https://www.eib.org/en/about/careers"],
  [/^(unicef)$/i, "https://jobs.unicef.org/"],
  [/^(international committee of the red cross|icrc)$/i, "https://careers.icrc.org/"],
];

async function tidyApplyLinks(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; title: string; apply_url: string | null; description_html: string | null; org_name: string | null; org_short: string | null; org_website: string | null }[]>`
    select j.id::int, j.title, j.apply_url, j.description_html, o.name as org_name, o.short_name as org_short, o.website as org_website
      from jobs j join organizations o on o.id = j.organization_id
     where j.status = 'active' and not j.is_demo`;
  for (const r of rows) {
    const rule = VACANCY_PAGES.find((v) => v.org.test(r.org_name ?? "") || v.org.test(r.org_short ?? ""));
    const onPage = Boolean(rule && r.apply_url && rule.onPage.test(r.apply_url));
    const id = rule && !onPage ? (r.description_html ?? "").match(rule.id)?.[1] ?? r.title.match(rule.id)?.[1] : undefined;
    // No vacancy page to build: a link to a page about recruitment becomes the employer's job search, which the button calls "Careers site".
    const home = !id && r.apply_url && isGuideLink(r.apply_url)
      ? CAREERS_HOMES.find(([re]) => re.test(r.org_name ?? "") || re.test(r.org_short ?? ""))?.[1] ?? siteUrl(r.org_website)
      : null;
    if (!id && !home) continue;
    const url = id ? rule!.url(id) : home!;
    if (url === r.apply_url) continue;
    out.links++;
    out.lines.push(`#${r.id}: apply link ${r.apply_url ?? "-"} → ${url}`);
    if (!dryRun) await sql`update jobs set apply_url = ${url}, apply_host = ${new URL(url).hostname}, updated_at = now() where id = ${r.id}`;
  }
}
