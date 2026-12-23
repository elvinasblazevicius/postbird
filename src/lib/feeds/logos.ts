/**
 * Organization icons. Fetched on the server during a sync (never by visitors'
 * browsers), stored in the database and served from /api/org-logo/<slug>.
 * The big employers' logos are files in logos/, each checked by eye; for the
 * others only a sharp one is used (logo-image.ts), from the organization's own
 * website or Google's icon service. Without one the site shows the initials.
 * Organizations with logo_blocked = true (for example because the organization
 * objected) never get one.
 *
 * UN system organizations and EU institutions get their icons too since
 * December 2026: the owner's decision, knowing that the UN asks for permission
 * to use its emblem. They only identify the employer of a vacancy, and every
 * page's footer says the site is independent. To take one down for good, set
 * logo_blocked (README, "Organization logos").
 *
 * Never fetched, stored or served, so these always show initials:
 *  - the Red Cross and Red Crescent Movement: the ICRC, the IFRC and the
 *    national societies. The emblems are protected by the Geneva Conventions
 *    and their misuse is an offence in many countries (in the US, 18 U.S.C. 706).
 *    Recognised by name or by website (see EMBLEM_NAME_RE, EMBLEM_DOMAIN_RE);
 *  - NATO (and its agencies) and INTERPOL, whose emblems need their permission.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { KNOWN_ORGS, type KnownOrg } from "@/config/organizations";
import { sql } from "@/lib/db";

/**
 * Names of Red Cross and Red Crescent organizations (the ICRC, the IFRC and national societies,
 * in the languages most of them use). Case-insensitive; the same pattern runs in JavaScript and
 * in PostgreSQL (~*), so it uses only syntax both understand.
 */
export const EMBLEM_NAME_RE = [
  "red ?cross", "red ?crescent", "red crystal", "icrc", "ifrc",
  "croix[- ]?rouge", "croissant[- ]?rouge", "cruz roja", "media luna roja", "cruz vermelha", "crescente vermelho",
  "croce rossa", "rote[sn]? ?kreuz", "rode ?kruis", "r[oøö]da? ?kors", "r[oøö]de ?kors", "punainen risti", "czerwony krzy",
  "crveni kri", "[čc]erven[ýy] k[řr]", "kızılay", "kizilay", "creu roja", "palang merah", "bulan sabit merah", "crucea ro[șşs]ie", "v[öo]r[öo]skereszt", "red star of david", "raudonasis kry", "punane rist", "sarkanais krusts", "чырвон(ы|ага) крыж", "красн(ый|ого) крест|червон(ий|ого) хрест", "赤十字|红十字|紅十字|적십자", "الهلال الأحمر|الصليب الأحمر", "ερυθρός σταυρός", "gurutze gorria", "magen david adom",
].join("|");

/** Websites of the same organizations (icrc.org, ifrc.org and national societies' sites). */
export const EMBLEM_DOMAIN_RE = [
  "icrc\\.org", "ifrc\\.org", "redcross", "redcrescent", "croix-?rouge", "cruzroja", "cruzvermelha", "crocerossa",
  "rotkreuz", "rodekruis", "r[oø]e?dekors", "rodakorset", "cervenykriz", "creuroja", "crucearosie", "voroskereszt", "redcruz", "pmi\\.or\\.id", "punainenristi", "raudonasiskryzius", "mdais\\.", "drk\\.de", "kizilay",
].join("|");

/** Organizations whose emblems may be used only with their permission: NATO (and its agencies) and INTERPOL. Same syntax rules. */
export const PERMISSION_NAME_RE = ["(^|[^a-z])nato([^a-z]|$)", "north atlantic treaty", "interpol"].join("|");
export const PERMISSION_DOMAIN_RE = ["nato\\.int", "interpol\\.int"].join("|");

const nameRe = new RegExp(`${EMBLEM_NAME_RE}|${PERMISSION_NAME_RE}`, "i");
const domainRe = new RegExp(`${EMBLEM_DOMAIN_RE}|${PERMISSION_DOMAIN_RE}`, "i");

/** Whether this organization's emblem must never be fetched, stored or served. Pure, so it is unit-tested. */
export function isLogoProtected(o: { name?: string | null; short_name?: string | null; website?: string | null; domains?: readonly string[] }): boolean {
  if ([o.name, o.short_name].some((n) => n && nameRe.test(n))) return true;
  return [o.website, ...(o.domains ?? [])].some((d) => d && domainRe.test(d));
}

/**
 * The same rule in SQL, for the organizations row `alias` (e.g. "o", or "organizations" when the
 * query has no alias): true when its emblem is protected.
 */
export const logoProtectedSql = (alias: string) => {
  const t = sql(alias);
  return sql`(concat_ws(' ', ${t}.name, ${t}.short_name) ~* ${EMBLEM_NAME_RE}
    or coalesce(${t}.website, '') ~* ${EMBLEM_DOMAIN_RE}
    or concat_ws(' ', ${t}.name, ${t}.short_name) ~* ${PERMISSION_NAME_RE}
    or coalesce(${t}.website, '') ~* ${PERMISSION_DOMAIN_RE})`;
};

/**
 * Removes any stored icon of an organization whose emblem is protected (e.g. stored before this
 * rule, or for an organization whose type or name changed). Run by every scheduled import.
 */
export async function clearProtectedLogos(): Promise<number> {
  const rows = await sql`
    update organizations set logo = null, logo_type = null
    where logo is not null and ${logoProtectedSql("organizations")}
    returning id`;
  return rows.length;
}

/** Employers checked per scheduled import, and the time that may take. */
const PER_RUN = 60;
const BUDGET_MS = 5 * 60_000;
const RECHECK_MISSING_DAYS = 30;
const REFRESH_DAYS = 90;

/**
 * Logos checked by eye and kept in the repository: logos/<first domain in src/config/organizations.ts>.png. These win over
 * anything found online, so a known employer's logo needs no website to answer and never changes by itself.
 */
export const LOGO_DIR = path.join(/* turbopackIgnore: true */ process.cwd(), "logos");
export const logoFile = (known: KnownOrg) => (known.domains?.[0] ? `${known.domains[0]}.png` : null);

/** The built-in employer an organization is: by its name, or by website and short name together (a link alone proves nothing). Pure, so it is unit-tested. */
export function knownOrg(o: { name: string; short_name: string | null; website: string | null }): KnownOrg | undefined {
  const name = o.name.trim().toLowerCase();
  return KNOWN_ORGS.find((k) => k.name.toLowerCase() === name)
    ?? KNOWN_ORGS.find((k) => k.aliases?.some((a) => a.toLowerCase() === name))
    ?? KNOWN_ORGS.find((k) => k.short && k.short === o.short_name && o.website && k.domains?.includes(o.website));
}

/** Puts those files on the employers they belong to. Returns the ids of all employers that have one. */
async function applyKeptLogos(): Promise<number[]> {
  const files = new Set(await readdir(LOGO_DIR).catch(() => [] as string[]));
  const orgs = await sql<{ id: number; name: string; short_name: string | null; website: string | null; stored: string | null }[]>`
    select id, name, short_name, website, md5(logo) as stored from organizations
    where not logo_blocked and not ${logoProtectedSql("organizations")}`;
  const kept: number[] = [];
  for (const o of orgs) {
    const known = knownOrg(o);
    const file = known && logoFile(known);
    if (!file || !files.has(file) || isLogoProtected(o) || isLogoProtected(known)) continue;
    kept.push(o.id);
    const logo = await readFile(path.join(LOGO_DIR, file));
    if (createHash("md5").update(logo).digest("hex") === o.stored) continue;
    await sql`update organizations set logo = ${logo}, logo_type = 'image/png', logo_checked_at = now() where id = ${o.id} and not logo_blocked`;
  }
  return kept;
}

/**
 * First the logos kept in the repository, then a look online for other employers with a website and no (recent) check:
 * only sharp ones are kept (logo-image.ts), and one that no longer has a good source goes. Returns how many were found online.
 */
export async function refreshOrgLogos(timeLeftMs: () => number): Promise<number> {
  await clearProtectedLogos();
  // Tests never visit real websites.
  if (process.env.VITEST && !process.env.LOGO_TEST) return 0;
  const kept = await applyKeptLogos();
  const { findLogo } = await import("./logo-image");
  const until = Date.now() + Math.min(BUDGET_MS, timeLeftMs());
  const orgs = await sql<{ id: number; name: string; short_name: string | null; website: string }[]>`
    select id, name, short_name, website from organizations
    where website is not null and not logo_blocked and not (id = any(${kept}::bigint[]))
      and not ${logoProtectedSql("organizations")}
      and (
      logo_checked_at is null
      or (logo is null and logo_checked_at < now() - make_interval(days => ${RECHECK_MISSING_DAYS}))
      or logo_checked_at < now() - make_interval(days => ${REFRESH_DAYS}))
    order by logo_checked_at nulls first
    limit ${PER_RUN}`;
  let saved = 0;
  for (const o of orgs) {
    if (Date.now() > until - 5000) break;
    if (isLogoProtected(o)) continue; // checked in SQL too; never fetched
    // First "try again tomorrow", which stays if the site can't be asked (what we have stays too) or if looking breaks the import.
    await sql`
      update organizations set logo_checked_at = now() - make_interval(days => case when logo is null then ${RECHECK_MISSING_DAYS - 1}::int else ${REFRESH_DAYS - 1}::int end)
      where id = ${o.id}`;
    const { logo, asked } = await findLogo(o.website, Math.min(until, Date.now() + 30_000), (host) => domainRe.test(host));
    if (!asked) continue;
    if (logo) saved++;
    await sql`
      update organizations set logo = ${logo ? Buffer.from(logo) : null}, logo_type = ${logo ? "image/png" : null}, logo_checked_at = now()
      where id = ${o.id} and not logo_blocked and not ${logoProtectedSql("organizations")}`;
  }
  return saved;
}
