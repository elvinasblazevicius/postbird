/**
 * City landing pages (/locations/geneva): one for each duty station in src/config/cities.ts.
 * A page lists the open vacancies whose city or location names the city, in the city's country.
 * Like every landing page it is offered to search engines only with enough vacancies (cityIndexMin;
 * see landingMetadata and the sitemap).
 * No database here, so it is unit-tested.
 */
import { DUTY_STATIONS } from "@/config/cities";
import { countryByCode, countryBySlug } from "@/config/countries";
import { LISTING_SETTINGS } from "@/config/import";
import { regionBySlug } from "@/config/regions";

export type CityPage = {
  slug: string;
  /** The name shown ("Geneva", "Washington, DC"). */
  name: string;
  /** The city's country (two-letter code). */
  code: string;
  /** Every spelling the feeds use, the shown name first ("Geneva", "Genève", "Genf"). */
  names: string[];
  /** The checked sentence on who is based there (CITY_FACTS); cities without one get only the numbers. */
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

/** One checked sentence about a city, with where and when it was checked. */
export type CityFact = {
  /** The sentence shown on the page. */
  text: string;
  /** The pages, on the named organizations' OWN websites, that say so (one or more per organization named). */
  source: string[];
  /** The day those pages were read (YYYY-MM-DD). */
  checked: string;
};

/**
 * Who is based in the city: one plain sentence each ("X has its headquarters in Y", "X has a
 * regional office in Y"). The rule: a sentence names an organization only if a page on that
 * organization's own website, listed in `source`, said so on the `checked` date; nothing is kept
 * from memory, and nothing is said about size or staff numbers (organizations are restructuring and
 * moving posts). A city without an entry shows only the numbers from the listings. To add or change
 * an entry, read the organization's page first and record it here.
 */
export const CITY_FACTS: Record<string, CityFact> = {
  "Geneva": {
    text: "WHO, the ILO, IOM, ITU and WIPO have their headquarters in Geneva, and the UN Office at Geneva and the World Trade Organization are based there.",
    source: [
      "https://www.who.int/about/contact-us", "https://www.ilo.org/about-ilo", "https://www.iom.int/contact-us", "https://www.itu.int/en/about/Pages/default.aspx",
      "https://www.wipo.int/about-wipo/en/", "https://www.ungeneva.org/en/about", "https://www.wto.org/english/thewto_e/whatis_e/whatis_e.htm",
    ],
    checked: "2026-12-13",
  },
  "New York": { text: "UNDP has its headquarters in New York.", source: ["https://www.undp.org/contact-us"], checked: "2026-12-13" },
  "Nairobi": {
    text: "The UN Office at Nairobi is the UN's only headquarters office in Africa, and the city is home to UNEP and to the headquarters of UN-Habitat.",
    source: ["https://www.unon.org/"],
    checked: "2026-12-13",
  },
  "Rome": { text: "FAO and IFAD have their headquarters in Rome.", source: ["https://www.fao.org/contact-us/en/", "https://www.ifad.org/en/contact-us"], checked: "2026-12-13" },
  "Vienna": {
    text: "UNIDO has its headquarters in Vienna, and the OSCE Secretariat is based there.",
    source: ["https://www.unido.org/about-us/who-we-are", "https://www.osce.org/secretariat"],
    checked: "2026-12-13",
  },
  "Bangkok": {
    text: "The UN Economic and Social Commission for Asia and the Pacific (ESCAP) is based at the United Nations Building in Bangkok.",
    source: ["https://www.unescap.org/contact"],
    checked: "2026-12-13",
  },
  "Copenhagen": {
    text: "Copenhagen is home to the headquarters of UNOPS and to UNICEF's Supply Division.",
    source: ["https://www.unops.org/about", "https://www.unicef.org/supply/about-us"],
    checked: "2026-12-13",
  },
  "Washington, DC": {
    text: "The Inter-American Development Bank and the Pan American Health Organization have their headquarters in Washington, DC, and the World Bank is based there.",
    source: ["https://www.iadb.org/en/who-we-are/about-idb", "https://www.paho.org/en/who-we-are", "https://www.worldbank.org/en/about/contacts"],
    checked: "2026-12-13",
  },
  "Brussels": {
    text: "The Council of the EU is based in Brussels, and NATO has its headquarters there.",
    source: ["https://www.consilium.europa.eu/en/contact/address/council-buildings/", "https://www.nato.int/cps/en/natohq/topics_49284.htm"],
    checked: "2026-12-13",
  },
  "Paris": { text: "UNESCO has its headquarters in Paris.", source: ["https://www.unesco.org/en/house"], checked: "2026-12-13" },
  "The Hague": {
    text: "The International Court of Justice has its seat in The Hague, and the International Criminal Court and the OPCW have their headquarters there.",
    source: ["https://www.icj-cij.org/court", "https://www.icc-cpi.int/about/the-court", "https://www.opcw.org/contact"],
    checked: "2026-12-13",
  },
  "London": { text: "The secretariat of the International Maritime Organization is in London.", source: ["https://www.imo.org/en/About/Pages/ContactUs.aspx"], checked: "2026-12-13" },
  "Addis Ababa": { text: "The African Union has its headquarters in Addis Ababa.", source: ["https://au.int/en/overview"], checked: "2026-12-13" },
  "Bonn": {
    text: "The UN Climate Change secretariat (UNFCCC) is located in Bonn, and the UN Volunteers programme is based there.",
    source: ["https://unfccc.int/about-us/about-the-secretariat", "https://www.unv.org/about-unv"],
    checked: "2026-12-13",
  },
  "Manila": {
    text: "The WHO Regional Office for the Western Pacific is in Manila, and the Asian Development Bank has its headquarters in Metro Manila.",
    source: ["https://www.who.int/westernpacific/about", "https://www.adb.org/who-we-are/about"],
    checked: "2026-12-13",
  },
  "Amman": {
    text: "UNRWA has headquarters in Amman, and UNICEF runs a regional office from the city.",
    source: ["https://www.unrwa.org/contact-us", "https://www.unicef.org/media/current-issues/future-focus-initiative"],
    checked: "2026-12-13",
  },
  "Dakar": { text: "UNICEF has its regional office for West and Central Africa in Dakar.", source: ["https://www.unicef.org/wca/about-us"], checked: "2026-12-13" },
  "Cairo": {
    text: "The World Food Programme has a regional office in Cairo.",
    source: ["https://www.wfp.org/audit-reports/internal-audit-wfps-regional-bureau-middle-east-northern-africa-and-eastern-europe"],
    checked: "2026-12-13",
  },
  "Beirut": { text: "The UN Economic and Social Commission for Western Asia (ESCWA) is based in Beirut.", source: ["https://www.unescwa.org/contact"], checked: "2026-12-13" },
  "Santiago": { text: "The UN Economic Commission for Latin America and the Caribbean (ECLAC) has its headquarters in Santiago.", source: ["https://www.cepal.org/en/about"], checked: "2026-12-13" },
  "Montreal": { text: "The Secretariat of the Convention on Biological Diversity is based in Montreal.", source: ["https://www.cbd.int/secretariat/"], checked: "2026-12-13" },
  "Abidjan": { text: "The African Development Bank has its headquarters in Abidjan.", source: ["https://www.afdb.org/en/contact-us"], checked: "2026-12-13" },
  "Panama City": { text: "UNICEF has its regional office for Latin America and the Caribbean in Panama City.", source: ["https://www.unicef.org/lac/en/contact-us"], checked: "2026-12-13" },
  "Istanbul": {
    text: "UNDP and UN Women run their regional offices for Europe and Central Asia from Istanbul.",
    source: ["https://www.undp.org/eurasia/about-us", "https://eca.unwomen.org/en/about-us/contact-us"],
    checked: "2026-12-13",
  },
  "Budapest": {
    text: "UNHCR's Global Service Centre and FAO's Regional Office for Europe and Central Asia are in Budapest.",
    source: ["https://www.unhcr.org/node/550", "https://www.fao.org/europe/en"],
    checked: "2026-12-13",
  },
  "Jakarta": { text: "The ASEAN Secretariat is in Jakarta.", source: ["https://asean.org/the-asean-secretariat-basic-mandate-functions-and-composition/"], checked: "2026-12-13" },
  "Turin": {
    text: "The UN System Staff College and the ILO's International Training Centre are in Turin.",
    source: ["https://www.unssc.org/about/who-we-are", "https://www.itcilo.org/about"],
    checked: "2026-12-13",
  },
  "Brindisi": { text: "The UN Global Service Centre, which supports UN field missions, is in Brindisi.", source: ["https://www.ungsc.org/"], checked: "2026-12-13" },
  "Strasbourg": { text: "The Council of Europe is based in Strasbourg.", source: ["https://www.coe.int/en/web/portal/contacts"], checked: "2026-12-13" },
  "Lyon": { text: "INTERPOL has its headquarters in Lyon.", source: ["https://www.interpol.int/en/Who-we-are/General-Secretariat"], checked: "2026-12-13" },
  "Incheon": { text: "The Green Climate Fund has its headquarters in Incheon.", source: ["https://www.greenclimate.fund/contact"], checked: "2026-12-13" },
  "Arusha": { text: "The East African Community has its headquarters in Arusha.", source: ["https://www.eac.int/overview-of-eac"], checked: "2026-12-13" },
};

/**
 * A city page without a checked sentence has only its numbers to say, so it is offered to search
 * engines from more vacancies than the usual landing-page threshold
 * (LISTING_SETTINGS.minJobsForIndexedLandingPage, which a city with a sentence keeps).
 */
export const CITY_MIN_JOBS_WITHOUT_INTRO = 8;

/** The fewest open vacancies at which a city's page is indexed and listed in the sitemap. */
export function cityIndexMin(city: Pick<CityPage, "about">): number {
  return city.about ? LISTING_SETTINGS.minJobsForIndexedLandingPage : Math.max(CITY_MIN_JOBS_WITHOUT_INTRO, LISTING_SETTINGS.minJobsForIndexedLandingPage);
}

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
    const fact = CITY_FACTS[page.name] ?? page.names.map((n) => CITY_FACTS[n]).find(Boolean);
    if (fact) page.about = fact.text;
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
 * checked sentence about the city when there is one. Nothing is claimed that the data or
 * CITY_FACTS doesn't hold. Pure, so it is unit-tested.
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
