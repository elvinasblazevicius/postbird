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
 *   - a closing date its text labels anywhere ("Application deadline: …"), "open until filled" wording, place text
 *     written backwards or garbled, remote places, a job board's wording in summaries, and organization types.
 * A listing's address (slug) never changes, so shared links keep working. `dryRun` reports only.
 */
import { sql } from "@/lib/db";
import { countryByCode } from "@/config/countries";
import { stripBoardSummary, stripBoardText } from "@/lib/board-text";
import { saysUntilFilled } from "@/lib/until-filled";
import { factsFromPage } from "./vacancy-page";
import { extractDeadline } from "./dates";
import { htmlToText } from "@/lib/text";
import { isGuideLink } from "./employer-link";
import { APPLICATION_SERVICES, isBareFrontPage } from "@/lib/apply-link";
import { isRemotePlace, isUnitCode, placeFromTitle, tidyPlaceText, placeFromWorkdayUrl, knownOrgByAtsPath, knownOrgByHost, knownOrgByName, knownOrgFromTitle, normalizeGrade, orgFromText, orgFromTitleAndLink, orgFromTitleCodes, toOrgRef, withoutTrailingPlace } from "./extract";
import { cleanTitle, completeCutTitle, stripOrgFromTitle } from "./title";

const isApplicationService = (host: string) => APPLICATION_SERVICES.some((d) => host === d || host.endsWith(`.${d}`));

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
  await tidySummaries(out, dryRun);
  await tidyGrades(out, dryRun);
  await tidyUntilFilled(out, dryRun);
  await tidyOrgTypes(out, dryRun);
  await tidyPlaceTexts(out, dryRun);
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
    // A recruitment-system account that belongs to one employer (worldvision.wd1.myworkdayjobs.com) decides over a
    // name the title starts with ("Global Fund Grant Manager" is World Vision's post on a Global Fund grant).
    const tenant = j.apply_host && isApplicationService(j.apply_host) ? knownOrgByHost(j.apply_host) : undefined;
    const byTenant = tenant && j.org_name && knownOrgByName(j.org_name)?.name !== tenant.name ? toOrgRef(tenant.name) : null;
    const canonical = retitled ?? byTenant ?? (j.org_name && knownOrgByName(j.org_name) ? toOrgRef(j.org_name) : null);
    const misfiled = Boolean(retitled) || Boolean(byTenant) || Boolean(canonical && j.org_slug && canonical.slug !== j.org_slug && orgSlugs.has(canonical.slug));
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
       and description_html ~* '(unjobnet|untalent|impactpool|unjobs[.]org|reliefweb|email.{0,10}protected|no longer open|show advice for this position|[0-9]:[0-9]{2}:[0-9]{2} ?[AP]M)'`;
  for (const r of rows) {
    const clean = stripBoardText(r.description_html);
    if (clean === r.description_html) continue;
    out.descriptions++;
    if (!dryRun) await sql`update jobs set description_html = ${clean || null}, updated_at = now() where id = ${r.id}`;
  }
}

/** A job board's wording in a listing's plain-text summary ("This position is no longer open.", shown when there is no description). */
async function tidySummaries(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; summary: string }[]>`
    select id::int, summary from jobs where status = 'active' and summary ~* '(no longer open|before you apply|at impactpool we do our best)'`;
  for (const r of rows) {
    const clean = stripBoardSummary(r.summary);
    if (clean === r.summary) continue;
    out.descriptions++;
    if (!dryRun) await sql`update jobs set summary = ${clean || null}, updated_at = now() where id = ${r.id}`;
  }
}

/** Undated listings whose text says applications are taken until the post is filled ("Open until filled" on the site). */
async function tidyUntilFilled(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; title: string; until_filled: boolean; text: string | null }[]>`
    select id::int, title, until_filled, concat_ws(' ', summary, left(description_html, 60000), left(page_text, 20000)) as text
      from jobs where status = 'active' and not is_demo
       and (until_filled or (deadline is null
            -- Only texts that could say so are read (saysUntilFilled decides).
            and concat_ws(' ', title, summary, description_html, page_text) ~* '(filled|rolling|ongoing|continuous|continual|first[- ]come|no (fixed )?(closing date|application deadline)|(closing date|deadline)[^a-z0-9]{0,4}(open|none))'))`;
  const yes: number[] = [];
  const no: number[] = [];
  for (const r of rows) {
    const says = saysUntilFilled(`${r.title} ${r.text ?? ""}`);
    if (says && !r.until_filled) yes.push(r.id);
    if (!says && r.until_filled) no.push(r.id);
  }
  out.lines.push(...yes.map((id) => `#${id}: open until filled`));
  if (dryRun) return;
  if (yes.length) await sql`update jobs set until_filled = true, updated_at = now() where id = any(${yes})`;
  if (no.length) await sql`update jobs set until_filled = false, updated_at = now() where id = any(${no})`;
}

/** Organizations stored without a type (so missing from the "UN system", "EU institution"… groups) that the known list names. */
async function tidyOrgTypes(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; name: string; short_name: string | null }[]>`select id::int, name, short_name from organizations where org_type is null`;
  for (const r of rows) {
    const k = knownOrgByName(r.name) ?? knownOrgByName(r.name.replace(/\s*\([^()]*\)\s*$/, "")) ?? knownOrgByName(r.short_name);
    if (!k) continue;
    out.lines.push(`organization #${r.id} "${r.name}": type ${k.type}`);
    if (!dryRun) await sql`update organizations set org_type = ${k.type}, short_name = coalesce(short_name, ${k.short ?? null}) where id = ${r.id}`;
  }
}

/**
 * Place text written backwards, twice or with garbled letters ("Juba Sudan Republic of South, South Sudan" → "Juba,
 * South Sudan"), a mission's base abroad ("Entebbe" filed under DR Congo → Uganda), and places that are themselves
 * remote ("Home based", "Anywhere") marked remote.
 */
async function tidyPlaceTexts(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; location_text: string; city: string | null; country_code: string | null; is_remote: boolean | null }[]>`
    select id::int, location_text, city, country_code, is_remote from jobs
     where status = 'active' and not is_demo and coalesce(location_text, '') <> ''`;
  for (const r of rows) {
    let text = tidyPlaceText(r.location_text);
    let country = r.country_code;
    let city = r.city ? tidyPlaceText(r.city) : r.city;
    if (/\bEntebbe\b/i.test(text) && country && country !== "UG" && (!city || /^entebbe$/i.test(city))) { country = "UG"; city = "Entebbe"; text = "Entebbe, Uganda"; }
    const remote = r.is_remote !== true && isRemotePlace(text);
    if (text === r.location_text && country === r.country_code && city === r.city && !remote) continue;
    out.places++;
    out.lines.push(`#${r.id}: place "${r.location_text}" → "${text}"${remote ? " (remote)" : ""}`);
    if (!dryRun) await sql`update jobs set location_text = ${text.slice(0, 200)}, country_code = ${country}, city = ${city},
      is_remote = case when ${remote} then true else is_remote end, updated_at = now() where id = ${r.id}`;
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

/** Labels that name an application's own closing date (not a deliverable's "Deadline:"). */
const APPLICATION_DEADLINE_RE = /\b(closing date|application(s)? (deadline|close|due)|deadline for applications?|apply (by|before)|vacancy closes|date limite (de|des) (candidature|dépôt)|fecha (l[ií]mite|de cierre))\b/i;

/** The date right after an application's own label ("Closing date: 3 Dec 2026"), not a deliverable's "Report deadline". */
export function applicationDeadline(text: string): string | null {
  const re = new RegExp(APPLICATION_DEADLINE_RE.source, "gi");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    // Only this label's own sentence, so a later "Report deadline: …" isn't read as it.
    const sentence = text.slice(m.index, m.index + 160).split(/\.\s+(?=[A-Z])|\n|;/)[0];
    const d = extractDeadline(sentence);
    if (d) return d;
  }
  return null;
}

/** A closing date the text labels as one ("Application deadline: 22 November 2026"), anywhere in it. */
export function labelledDeadline(html: string): string | null {
  return extractDeadline(htmlToText(html));
}

/** Closing dates the listing's own description states ("Closing Date: Dec 3, 2026"), for listings without one. */
async function tidyDeadlines(out: TidyResult, dryRun: boolean) {
  const rows = await sql<{ id: number; title: string; apply_url: string | null; text: string }[]>`
    select id::int, title, apply_url,
           concat_ws('', description_html, '<p>' || summary || '</p>', '<p>' || left(page_text, 20000) || '</p>') as text from jobs
     where status = 'active' and not is_demo and deadline is null
       and concat_ws(' ', description_html, summary, page_text) ~* '(deadline|closing|close[sd]? on|apply (by|before)|applications? (are )?due|date limite|fecha)'`;
  // A labelled closing date within the last two months (the listing has closed: it is closed by the import's
  // expiry step) or within a year ahead (not a contract end date read by mistake).
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  const yearOut = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  for (const r of rows) {
    const d = labelledDeadline(r.text);
    if (!d || d < since || d > yearOut) continue;
    // A past date closes the listing, so only an application's own label may ("Closing date", "Application
    // deadline", "Apply by"), never a bare "Deadline:" (a deliverable's), nor a text that takes applications
    // until the post is filled.
    if (d < today && (applicationDeadline(htmlToText(r.text)) !== d || saysUntilFilled(`${r.title} ${htmlToText(r.text)}`))) continue;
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
      // Never the organization's bare front page (isBareFrontPage): such a listing is taken down instead.
      ? CAREERS_HOMES.find(([re]) => re.test(r.org_name ?? "") || re.test(r.org_short ?? ""))?.[1] ?? (isBareFrontPage(siteUrl(r.org_website)) ? null : siteUrl(r.org_website))
      : null;
    if (!id && !home) continue;
    const url = id ? rule!.url(id) : home!;
    if (url === r.apply_url) continue;
    out.links++;
    out.lines.push(`#${r.id}: apply link ${r.apply_url ?? "-"} → ${url}`);
    if (!dryRun) await sql`update jobs set apply_url = ${url}, apply_host = ${new URL(url).hostname}, updated_at = now() where id = ${r.id}`;
  }
}
