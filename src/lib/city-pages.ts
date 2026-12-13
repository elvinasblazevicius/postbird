/**
 * City landing pages (/locations/geneva): one for each duty station in src/config/cities.ts.
 * A page lists the open vacancies whose city or location names the city, in the city's country.
 * Like every landing page it is offered to search engines only with enough vacancies
 * (LISTING_SETTINGS.minJobsForIndexedLandingPage; see landingMetadata and the sitemap).
 * No database here, so it is unit-tested.
 */
import { DUTY_STATIONS } from "@/config/cities";
import { countryByCode, countryBySlug } from "@/config/countries";
import { regionBySlug } from "@/config/regions";

export type CityPage = {
  slug: string;
  /** The name shown ("Geneva", "Washington, DC"). */
  name: string;
  /** The city's country (two-letter code). */
  code: string;
  /** Every spelling the feeds use, the shown name first ("Geneva", "Genève", "Genf"). */
  names: string[];
  /** One checked sentence on who is based there; cities without one get only the numbers. */
  about?: string;
};

/** Other spellings in DUTY_STATIONS → the name the page uses. Spellings that differ only by accents or apostrophes are matched without this. */
const SAME_CITY: Record<string, string> = {
  "Genève": "Geneva", "Geneve": "Geneva", "Genf": "Geneva", "Ginevra": "Geneva",
  "Washington": "Washington, DC", "Washington DC": "Washington, DC",
  "Kiev": "Kyiv",
  "Delhi": "New Delhi",
  "Sanaa": "Sana'a",
  "Ndjamena": "N'Djamena",
};

/**
 * Who is based in the city: one plain sentence each, limited to well-known headquarters and
 * regional offices (checked against the organizations' own websites). Add a city only with a
 * fact that can be checked the same way; never a guess.
 */
const ABOUT: Record<string, string> = {
  "Geneva": "The UN Office at Geneva, WHO, UNHCR, the ILO, IOM, ITU, WIPO and the World Trade Organization have their headquarters in Geneva.",
  "New York": "New York is home to UN Headquarters and to the headquarters of UNDP, UNICEF, UNFPA and UN Women.",
  "Nairobi": "The UN Office at Nairobi is the UN's headquarters in Africa, and UNEP and UN-Habitat have their world headquarters there.",
  "Rome": "Rome hosts the UN's three food agencies: FAO, the World Food Programme and IFAD.",
  "Vienna": "Vienna hosts the UN Office at Vienna and the headquarters of the IAEA, UNIDO, UNODC and the OSCE Secretariat.",
  "Bangkok": "Bangkok is a UN hub for Asia and the Pacific: ESCAP has its headquarters there, and many agencies run their regional offices from the city.",
  "Copenhagen": "Copenhagen is home to the headquarters of UNOPS, the WHO Regional Office for Europe and UNICEF's Supply Division.",
  "Washington, DC": "The World Bank Group, the IMF, the Inter-American Development Bank and the Pan American Health Organization have their headquarters in Washington, DC.",
  "Brussels": "Brussels is the seat of the European Commission and the Council of the EU, and NATO has its headquarters there.",
  "Paris": "UNESCO and the OECD have their headquarters in Paris.",
  "The Hague": "The Hague hosts the International Court of Justice, the International Criminal Court and the OPCW.",
  "London": "The EBRD and the International Maritime Organization have their headquarters in London.",
  "Addis Ababa": "Addis Ababa hosts the headquarters of the African Union and of the UN Economic Commission for Africa.",
  "Bonn": "The UN Climate Change secretariat (UNFCCC) and the UN Volunteers programme have their headquarters in Bonn.",
  "Manila": "The Asian Development Bank and the WHO Regional Office for the Western Pacific have their headquarters in Manila.",
  "Amman": "UNRWA has headquarters in Amman, and UNICEF runs its Middle East and North Africa regional office from the city.",
  "Dakar": "Dakar is a hub for West and Central Africa: UNICEF and the World Food Programme, among others, have their regional offices there.",
  "Cairo": "The WHO Regional Office for the Eastern Mediterranean and the World Food Programme's regional office for the Middle East and North Africa are in Cairo.",
  "Beirut": "The UN Economic and Social Commission for Western Asia (ESCWA) has its headquarters in Beirut.",
  "Santiago": "The UN Economic Commission for Latin America and the Caribbean (ECLAC) has its headquarters in Santiago.",
  "Montreal": "ICAO, the UN's civil aviation agency, and the Secretariat of the Convention on Biological Diversity have their headquarters in Montreal.",
  "Abidjan": "The African Development Bank has its headquarters in Abidjan.",
  "Panama City": "Panama City is a hub for Latin America and the Caribbean: UNICEF, UNDP and the World Food Programme, among others, have their regional offices there.",
  "Istanbul": "UNDP and UN Women run their regional offices for Europe and Central Asia from Istanbul.",
  "Budapest": "UNHCR's Global Service Centre and FAO's Regional Office for Europe and Central Asia are in Budapest.",
  "Jakarta": "The ASEAN Secretariat has its headquarters in Jakarta.",
  "Turin": "Turin hosts the ILO's International Training Centre, the UN System Staff College and UNICRI.",
  "Brindisi": "The UN Global Service Centre, which supports UN field missions, is in Brindisi.",
  "Strasbourg": "The Council of Europe and the European Court of Human Rights are in Strasbourg, which is also the seat of the European Parliament.",
  "Frankfurt": "The European Central Bank has its headquarters in Frankfurt.",
  "Lyon": "INTERPOL and the WHO's International Agency for Research on Cancer have their headquarters in Lyon.",
  "Tokyo": "The United Nations University has its headquarters in Tokyo.",
  "Incheon": "The Green Climate Fund has its headquarters in Incheon.",
  "Arusha": "The East African Community has its headquarters in Arusha.",
};

/** Lower case, without accents: how names are compared (as pb_fold does in the database). */
export function foldPlace(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019]/g, "'").toLowerCase().trim();
}

const slugOf = (name: string) => foldPlace(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function build(): CityPage[] {
  const bySlug = new Map<string, CityPage>();
  for (const [raw, code] of Object.entries(DUTY_STATIONS)) {
    const name = SAME_CITY[raw] ?? raw;
    const slug = slugOf(name);
    // A city named like a country or region has that page already.
    if (!slug || countryBySlug(slug) || regionBySlug(slug)) continue;
    const page = bySlug.get(slug) ?? { slug, name, code, names: [name] };
    // Of two spellings with one slug ("Bogotá", "Bogota"), the accented one is the name shown.
    if (/[^\x20-\x7e]/.test(name) && !/[^\x20-\x7e]/.test(page.name)) page.name = name;
    for (const n of [name, raw]) if (!page.names.includes(n)) page.names.push(n);
    bySlug.set(slug, page);
  }
  for (const page of bySlug.values()) {
    page.names = [page.name, ...page.names.filter((n) => n !== page.name)];
    const about = ABOUT[page.name] ?? page.names.map((n) => ABOUT[n]).find(Boolean);
    if (about) page.about = about;
  }
  return [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const CITY_PAGES: CityPage[] = build();
const BY_SLUG = new Map(CITY_PAGES.map((c) => [c.slug, c]));

export function cityPageBySlug(slug: string): CityPage | undefined {
  return BY_SLUG.get(slug);
}

/** The city page for a vacancy's city in its country ("Genève" in CH → Geneva), if there is one. */
export function cityPageFor(city: string | null | undefined, countryCode: string | null | undefined): CityPage | undefined {
  if (!city || !countryCode) return undefined;
  const folded = foldPlace(city);
  return CITY_PAGES.find((c) => c.code === countryCode && c.names.some((n) => foldPlace(n) === folded));
}

/**
 * The Postgres pattern for a city's names as whole words in folded text (pb_fold): "\m(geneva|geneve|genf)\M".
 * An apostrophe matches either kind, or none ("Sana'a", "Sana’a", "Sanaa").
 */
export function cityPattern(city: CityPage): string {
  const names = [...new Set(city.names.map(foldPlace))].sort((a, b) => b.length - a.length);
  const one = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['\u2019]?").replace(/[\s,]+/g, "[ ,]+");
  return `\\m(${[...new Set(names.map(one))].join("|")})\\M`;
}

/** "Geneva, Switzerland". */
export function cityWithCountry(city: CityPage): string {
  const country = countryByCode(city.code)?.name;
  return country ? `${city.name}, ${country}` : city.name;
}

/**
 * The page's intro, two or three short sentences: the numbers from the open listings, then the
 * checked sentence about the city when there is one. Nothing is claimed that the data or ABOUT
 * doesn't hold. Pure, so it is unit-tested.
 */
export function cityIntro(city: CityPage, data: { count: number; orgs: { name: string; count: number }[] }): string {
  const country = countryByCode(city.code)?.name;
  const place = country ? `${city.name}, ${country}` : city.name;
  const names = data.orgs.slice(0, 3).map((o) => o.name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
  const others = data.orgs.length - names.length;
  const first =
    data.count === 0 ? `We list no open vacancies in ${place} right now.` :
    data.orgs.length === 0 ? `${data.count === 1 ? "1 open vacancy" : `${data.count} open vacancies`} with a duty station in ${place}.` :
    data.orgs.length === 1 ? `${data.count === 1 ? "1 open vacancy" : `${data.count} open vacancies`} with a duty station in ${place}, at ${list}.` :
    `${data.count} open vacancies with a duty station in ${place}, at ${data.orgs.length} organizations${others > 0 ? ` including ${list}` : `: ${list}`}.`;
  return [first, city.about].filter(Boolean).join(" ");
}
