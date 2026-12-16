/**
 * The import's current rules applied again to every open listing, on every scheduled import
 * (src/lib/feeds/sync.ts), so a rule added or improved later reaches the listings already on the site
 * without anyone running anything:
 *   - the title clean-up (codes, empty placeholders, the organization's name or a repeated place);
 *   - the employer, when a listing has none (or only an internal unit code) and its link, recruitment
 *     account or title names one; a known organization stored under a second spelling moves to its entry;
 *   - job-board text in descriptions (src/lib/board-text.ts);
 *   - grades in the import's form ("P4" → "P-4");
 *   - the place a listing's own description states, when it has none.
 * A listing's address (slug) never changes, so shared links keep working. `dryRun` reports only.
 */
import { sql } from "@/lib/db";
import { countryByCode } from "@/config/countries";
import { stripBoardText } from "@/lib/board-text";
import { factsFromPage } from "./vacancy-page";
import { isGuideLink } from "./employer-link";
import { isUnitCode, placeFromTitle, placeFromWorkdayUrl, knownOrgByAtsPath, knownOrgByHost, knownOrgByName, knownOrgFromTitle, normalizeGrade, orgFromText, orgFromTitleAndLink, orgFromTitleCodes, toOrgRef, withoutTrailingPlace } from "./extract";
import { cleanTitle, completeCutTitle, stripOrgFromTitle } from "./title";

export type TidyResult = { checked: number; titles: number; employers: number; descriptions: number; grades: number; places: number; links: number; deadlines: number; lines: string[] };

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
  const out: TidyResult = { checked: 0, titles: 0, employers: 0, descriptions: 0, grades: 0, places: 0, links: 0, deadlines: 0, lines: [] };
  await tidyApplyLinks(out, dryRun);
  // Places first: a title's trailing place ("…, Maseru – Lesotho") is read before the title clean-up drops it.
  await tidyPlaces(out, dryRun);
  await tidyDeadlines(out, dryRun);
  await tidyTowns(out, dryRun);
  await tidyTitlesAndEmployers(out, dryRun);
  await tidyDescriptions(out, dryRun);
  await tidyGrades(out, dryRun);
  return out;
}

/** Employers named at the start of their own titles, whatever site the listing came from. */
const TITLE_EMPLOYERS = [{ re: /^UN Women\b/, name: "UN Women" }, { re: /^UN-Habitat\b/i, name: "UN-Habitat" }];
/** Titles an earlier tidy-up cut short ("UN-Habitat Intern" stored as "Habitat Intern" under the UN): restored first. */
const restoreTitle = (title: string, org: string | null) =>
  /^United Nations Secretariat$/i.test(org ?? "") && /^Habitat\s/.test(title) ? `UN-${title}` : title;

/**
 * EuroJobSites names the employer in its titles: "Legal Policy Intern – CCBE – Council of Bars and Law Societies
 * of Europe, Brussels" (role – acronym – full name, town). The full name, when the acronym's letters start it
 * or it is the acronym's spelled-out form, is taken as written.
 */
export function boardTitleOrg(title: string, host: string | null): string | null {
  if (!/(^|\.)eurojobsites\.com$/i.test(host ?? "")) return null;
  const m = title.match(/\s[–—-]\s([A-Z][A-Za-z0-9&]{1,11})\s[–—-]\s([^,–—]{4,100}?)(?:,\s*[^,–—]{2,40})?$/);
  // A full name that itself holds dashes ("Zentralverband der Elektro – und Digitalindustrie"): the acronym.
  if (!m) return title.match(/\s[–—-]\s([A-Z][A-Z0-9&]{2,11})\s[–—-]\s\p{Lu}/u)?.[1] ?? null;
  const name = m[2].replace(/\s+[–—-]\s+/g, " – ").trim();
  // The full name only when it reads as one: three words or more and not a place ("Frankfurt am Main");
  // otherwise the acronym itself if it is one ("ECPA – Brussels"), never a town or a field ("Energy – Brussels").
  const acronym = m[1];
  if (name.split(/\s+/).length >= 3 && !placeFromTitle(name)) return name;
  return /^[A-Z][A-Z0-9&]{1,11}$/.test(acronym) ? acronym : null;
}

async function tidyTitlesAndEmployers(out: TidyResult, dryRun: boolean) {
  const jobs = await sql<{ id: number; title: string; apply_url: string | null; apply_host: string | null; org_name: string | null; org_short: string | null; org_slug: string | null; text: string | null }[]>`
    select j.id::int, j.title, j.apply_url, j.apply_host, o.name as org_name, o.short_name as org_short, o.slug as org_slug,
           -- What the employer's page (or else the feed) says, only for listings still without an employer.
           case when j.organization_id is null then left(coalesce(nullif(j.page_text, ''), j.description_html), 30000) end as text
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
      : knownOrgByHost(j.apply_host ?? "") ?? knownOrgByAtsPath(j.apply_url ?? "") ?? knownOrgFromTitle(j.title) ?? orgFromTitleCodes(j.title) ?? orgFromText(j.text);
    const named = !found && !current ? orgFromTitleAndLink(j.title, j.apply_url) ?? boardTitleOrg(j.title, j.apply_host) : null;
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
       and description_html ~* '(unjobnet|untalent|impactpool|unjobs[.]org|reliefweb|email.{0,10}protected|no longer open|show advice for this position)'`;
  for (const r of rows) {
    const clean = stripBoardText(r.description_html);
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
    const seg = decodeURIComponent(r.apply_url.match(/\/job\/([^/?#]+)\/[^/?#]+/)?.[1] ?? "");
    const country = countryByCode(r.country_code)?.name ?? "";
    let town = seg.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
    if (country) town = town.replace(new RegExp(`\\s*${country.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"), "").trim();
    town = town.replace(/\s+(?:USA|US|UK|Vietnam|DRC)$/i, "").replace(/\s+[A-Z]{2}$/, "").replace(/\s+(?:AP|GMD|Operations Office|Office|Zone)$/i, "").trim();
    // Only a plain town name: no country left over, no remote or regional wording, not too long.
    if (!town || town.length > 30 || /\d|remote|cluster|region|national|country|multiple/i.test(town) || /^(nord|sud|north|south|east|west|centre|center)\b/i.test(town) || town.toLowerCase() === country.toLowerCase()) continue;
    out.places++;
    out.lines.push(`#${r.id}: town "${town}"`);
    if (!dryRun) await sql`update jobs set city = ${town}, updated_at = now() where id = ${r.id}`;
  }
}

/** Closing dates the listing's own description states ("Closing Date: Dec 3, 2026"), for listings without one. */
async function tidyDeadlines(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; title: string; apply_url: string | null; description_html: string }[]>`
    select id::int, title, apply_url, description_html from jobs
     where status = 'active' and not is_demo and deadline is null and description_html is not null`;
  const today = new Date().toISOString().slice(0, 10);
  const yearOut = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  for (const r of rows) {
    const d = factsFromPage(r.title, r.apply_url ?? "", r.description_html)?.deadline;
    // Only a date still to come and within a year (not a contract end date read by mistake).
    if (!d || d < today || d > yearOut) continue;
    out.deadlines++;
    out.lines.push(`#${r.id}: closing date ${d}`);
    if (!dryRun) await sql`update jobs set deadline = ${d}, updated_at = now() where id = ${r.id}`;
  }
}

/** Duty-station names shared by places in different countries. */
const AMBIGUOUS_CITIES = /^(valencia|san jos[eé]|santiago|c[oó]rdoba|m[eé]rida|le[oó]n|san juan|victoria|kingston|georgetown|hamilton|tripoli|santa cruz|la paz|barcelona|cartagena|granada|toledo|alexandria|san fernando|trinidad|concepci[oó]n|salamanca)\b/i;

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
