/**
 * Organization icons. Fetched on the server during a sync (never by visitors'
 * browsers), stored in the database and served from /api/org-logo/<slug>.
 * Only sharp logos are used (logo-image.ts): from the organization's own
 * website, an address chosen by hand (KnownOrg.logo), or Google's icon service;
 * without a good one the site shows the organization's initials. Organizations with logo_blocked = true
 * (for example because the organization objected) are never fetched.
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
import { KNOWN_ORGS } from "@/config/organizations";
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

/** The logo chosen by hand for an employer (src/config/organizations.ts), found by its name or website. */
const chosenLogo = (o: { name: string; website: string }) => KNOWN_ORGS.find((k) => k.logo && (k.name === o.name || k.domains?.includes(o.website)))?.logo;

/**
 * Looks for the logos of employers with a website and no (recent) check: only sharp ones are kept (logo-image.ts), and
 * one that no longer has a good source goes. Returns how many were saved.
 */
export async function refreshOrgLogos(timeLeftMs: () => number): Promise<number> {
  await clearProtectedLogos();
  // Tests never visit real websites.
  if (process.env.VITEST && !process.env.LOGO_TEST) return 0;
  const { findLogo } = await import("./logo-image");
  const until = Date.now() + Math.min(BUDGET_MS, timeLeftMs());
  const orgs = await sql<{ id: number; name: string; short_name: string | null; website: string }[]>`
    select id, name, short_name, website from organizations
    where website is not null and not logo_blocked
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
    const { logo, asked } = await findLogo(o.website, chosenLogo(o), Math.min(until, Date.now() + 30_000));
    if (logo) saved++;
    await sql`
      update organizations set
        -- Nothing good found: none. A site that couldn't be asked: what we have stays, and it is asked again tomorrow.
        logo = case when ${asked} then ${logo ? Buffer.from(logo) : null}::bytea else logo end,
        logo_type = case when ${asked} then ${logo ? "image/png" : null}::text else logo_type end,
        logo_checked_at = case when ${asked} then now() else now() - make_interval(days => case when logo is null then ${RECHECK_MISSING_DAYS - 1}::int else ${REFRESH_DAYS - 1}::int end) end
      where id = ${o.id} and not logo_blocked and not ${logoProtectedSql("organizations")}`;
  }
  return saved;
}
