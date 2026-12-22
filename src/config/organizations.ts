/**
 * Known organizations. Used ONLY to recognise and tidy up names that
 * already appear in a feed (e.g. "United Nations Children's Fund" and
 * "UNICEF" become one organization), and to recognise an employer from
 * the domain of the official vacancy link. It never adds an
 * organization to a job on its own.
 *
 * Organizations not in this list are still imported, using the name
 * found in the feed. Add entries here whenever you see duplicates.
 */
export type OrgType =
  | "UN system"
  | "International financial institution"
  | "EU institution"
  | "International organization"
  | "NGO";

export type KnownOrg = {
  /** Display name. */
  name: string;
  /** Short name or acronym, if commonly used. */
  short?: string;
  /** Text of the organization's badge (a monogram, at most 6 characters) when the short name doesn't fit or there is none. */
  badge?: string;
  type: OrgType;
  /** Other spellings seen in feeds (case-insensitive, exact match after trimming). */
  aliases?: string[];
  /** Hostnames of the organization's own career sites (subdomains match too). */
  domains?: string[];
  /**
   * Where every one of its posts is (an organization on one site): used only for a listing that
   * names no place at all. Never for an organization with offices elsewhere.
   */
  site?: { country: string; city: string };
  /**
   * The address of its official logo, for an organization whose website has no good icon (src/lib/feeds/logo-image.ts,
   * which also refuses one that isn't sharp). `start`: only the symbol a very wide logo begins with.
   */
  logo?: { url: string; start?: boolean };
};

export const KNOWN_ORGS: KnownOrg[] = [
  { name: "United Nations Secretariat", short: "UN", type: "UN system", aliases: ["United Nations", "UN Secretariat", "Inspira", "UN Careers"], domains: ["careers.un.org", "inspira.un.org"] },
  { name: "UNICEF", short: "UNICEF", type: "UN system", aliases: ["United Nations Children's Fund", "United Nations Childrens Fund", "UN Children's Fund"], domains: ["unicef.org"], logo: { url: "https://www.unicef.org/sites/default/files/social-media-images/UNICEF_EN_logo_bakcup_image.png" } },
  { name: "UNDP", short: "UNDP", type: "UN system", aliases: ["United Nations Development Programme"], domains: ["undp.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/UNDP%20logo.svg?width=500" } },
  { name: "World Health Organization", short: "WHO", type: "UN system", aliases: ["WHO"], domains: ["who.int"] },
  { name: "Pan American Health Organization", short: "PAHO", type: "UN system", aliases: ["PAHO"], domains: ["paho.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/Pan%20American%20Health%20Organization%20Logo.png?width=500", start: true } },
  { name: "UNOPS", short: "UNOPS", type: "UN system", aliases: ["United Nations Office for Project Services"], domains: ["unops.org"], logo: { url: "https://content.unops.org/assets/img/logos/unops_logo.svg?mtime=1517243386", start: true } },
  { name: "UNHCR", short: "UNHCR", type: "UN system", aliases: ["United Nations High Commissioner for Refugees", "UN Refugee Agency", "The UN Refugee Agency", "ACNUR"], domains: ["unhcr.org"] },
  { name: "World Food Programme", short: "WFP", type: "UN system", aliases: ["WFP", "United Nations World Food Programme"], domains: ["wfp.org"] },
  { name: "FAO", short: "FAO", type: "UN system", aliases: ["Food and Agriculture Organization", "Food and Agriculture Organization of the United Nations"], domains: ["fao.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/FAO%20logo.svg?width=500" } },
  { name: "International Labour Organization", short: "ILO", type: "UN system", aliases: ["ILO"], domains: ["ilo.org"] },
  { name: "International Organization for Migration", short: "IOM", type: "UN system", aliases: ["IOM", "UN Migration", "OIM"], domains: ["iom.int", "fa-evlj-saasfaprod1.fa.ocs.oraclecloud.com"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/Logo%20der%20International%20Organization%20for%20Migration%20(IOM).jpg" } },
  { name: "UNFPA", short: "UNFPA", type: "UN system", aliases: ["United Nations Population Fund"], domains: ["unfpa.org"], logo: { url: "https://www.unfpa.org/themes/custom/unfpa_global_redesign/logo.svg" } },
  { name: "UN Women", short: "UN Women", badge: "UNW", type: "UN system", aliases: ["United Nations Entity for Gender Equality and the Empowerment of Women"], domains: ["unwomen.org"] },
  { name: "UNESCO", short: "UNESCO", type: "UN system", aliases: ["United Nations Educational, Scientific and Cultural Organization"], domains: ["unesco.org"] },
  { name: "UNEP", short: "UNEP", type: "UN system", aliases: ["United Nations Environment Programme", "UN Environment Programme"], domains: ["unep.org"] },
  { name: "UN-Habitat", short: "UN-Habitat", type: "UN system", aliases: ["United Nations Human Settlements Programme"], domains: ["unhabitat.org"] },
  { name: "OCHA", short: "OCHA", type: "UN system", aliases: ["UN OCHA", "United Nations Office for the Coordination of Humanitarian Affairs"], domains: ["unocha.org"], logo: { url: "https://www.unocha.org/themes/custom/common_design_subtheme/img/logos/ocha-lockup-blue.svg", start: true } },
  { name: "UNIDO", short: "UNIDO", type: "UN system", aliases: ["United Nations Industrial Development Organization"], domains: ["unido.org"] },
  { name: "UNRWA", short: "UNRWA", type: "UN system", aliases: ["United Nations Relief and Works Agency for Palestine Refugees in the Near East"], domains: ["unrwa.org"] },
  { name: "UNODC", short: "UNODC", type: "UN system", aliases: ["United Nations Office on Drugs and Crime"], domains: ["unodc.org"] },
  { name: "UNAIDS", short: "UNAIDS", type: "UN system", aliases: ["Joint United Nations Programme on HIV/AIDS"], domains: ["unaids.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/UNAIDS.svg?width=500", start: true } },
  { name: "UN Volunteers", short: "UNV", type: "UN system", aliases: ["UNV", "United Nations Volunteers"], domains: ["unv.org", "app.unv.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/UN%20Volunteers%20logo.svg?width=500", start: true } },
  { name: "ITU", short: "ITU", type: "UN system", aliases: ["International Telecommunication Union"], domains: ["itu.int"], logo: { url: "https://www.itu.int/PublishingImages/masterpage/logos/ITU-logo.svg" } },
  { name: "IAEA", short: "IAEA", type: "UN system", aliases: ["International Atomic Energy Agency"], domains: ["iaea.org", "iaea.taleo.net"] },
  { name: "WIPO", short: "WIPO", type: "UN system", aliases: ["World Intellectual Property Organization"], domains: ["wipo.int", "wipo.taleo.net"] },
  { name: "IFAD", short: "IFAD", type: "UN system", aliases: ["International Fund for Agricultural Development"], domains: ["ifad.org"] },
  { name: "World Bank Group", short: "World Bank", badge: "WB", type: "International financial institution", aliases: ["World Bank", "The World Bank", "IFC", "International Finance Corporation"], domains: ["worldbank.org", "ifc.org", "worldbankgroup.csod.com"], logo: { url: "https://www.worldbank.org/ext/en/media_1b9d836624bdfd028dfbe9f018f3f12e52326504c.svg", start: true } },
  { name: "International Monetary Fund", short: "IMF", type: "International financial institution", aliases: ["IMF"], domains: ["imf.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/IMF-Seal%20ENG%20RGB.svg?width=500" } },
  { name: "Asian Development Bank", short: "ADB", type: "International financial institution", aliases: ["ADB"], domains: ["adb.org"] },
  { name: "African Development Bank", short: "AfDB", type: "International financial institution", aliases: ["AfDB", "African Development Bank Group"], domains: ["afdb.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/Logo%20Afrikanische%20Entwicklungsbank.svg?width=500" } },
  { name: "Inter-American Development Bank", short: "IDB", type: "International financial institution", aliases: ["IDB", "IADB", "IDB Group", "Inter-American Development Bank Group"], domains: ["iadb.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/IDB%20logo.svg?width=500", start: true } },
  { name: "EBRD", short: "EBRD", type: "International financial institution", aliases: ["European Bank for Reconstruction and Development"], domains: ["ebrd.com"] },
  { name: "European Investment Bank", short: "EIB", type: "International financial institution", aliases: ["EIB"], domains: ["eib.org"] },
  { name: "INTERPOL", short: "INTERPOL", badge: "IPOL", type: "International organization", aliases: ["International Criminal Police Organization", "ICPO-INTERPOL"], domains: ["interpol.int", "209400.jobs2web.com"] },
  { name: "OECD", short: "OECD", type: "International organization", aliases: ["Organisation for Economic Co-operation and Development", "Organization for Economic Cooperation and Development"], domains: ["oecd.org"] },
  { name: "NATO", short: "NATO", type: "International organization", aliases: ["North Atlantic Treaty Organization", "NATO Communications and Information Agency", "NCIA"], domains: ["nato.int", "ncia.nato.int", "nato.taleo.net"] },
  { name: "European Space Agency", short: "ESA", type: "International organization", aliases: ["ESA"], domains: ["esa.int"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/European%20Space%20Agency%20logo.svg?width=500", start: true } },
  { name: "Alliance of Bioversity International and CIAT", type: "International organization", aliases: ["Bioversity International", "Alliance Bioversity-CIAT", "CIAT"], domains: ["alliancebioversityciat.org", "bioversityinternational.org", "bioversityinternational.zohorecruit.eu"] },
  { name: "Transparency International", type: "NGO", aliases: ["Transparency International (Secretariat)", "Transparency International Secretariat"], domains: ["transparency.org", "transparency.softgarden.io", "transparencycdn.org"] },
  { name: "OSCE", short: "OSCE", type: "International organization", aliases: ["Organization for Security and Co-operation in Europe"], domains: ["osce.org"] },
  { name: "Council of Europe", badge: "CoE", type: "International organization", domains: ["coe.int"] },
  { name: "European Commission", type: "EU institution", aliases: ["EC"], domains: ["commission.europa.eu"] },
  { name: "European Central Bank", short: "ECB", site: { country: "DE", city: "Frankfurt am Main" }, type: "EU institution", aliases: ["ECB"], domains: ["ecb.europa.eu"] },
  { name: "European External Action Service", short: "EEAS", type: "EU institution", aliases: ["EEAS"], domains: ["eeas.europa.eu"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/Flag%20of%20Europe.svg?width=500" } },
  { name: "EPSO (EU institutions)", short: "EPSO", type: "EU institution", aliases: ["EPSO", "European Personnel Selection Office"], domains: ["epso.europa.eu", "eu-careers.europa.eu"] },
  // Red Cross and Red Crescent: their emblem is protected (Geneva Conventions), so no logo is ever
  // fetched, stored or served for them or any national society (isLogoProtected in src/lib/feeds/logos.ts).
  { name: "International Committee of the Red Cross", short: "ICRC", type: "International organization", aliases: ["ICRC"], domains: ["icrc.org"] },
  { name: "IFRC", short: "IFRC", type: "International organization", aliases: ["International Federation of Red Cross and Red Crescent Societies"], domains: ["ifrc.org"] },
  { name: "Médecins Sans Frontières", short: "MSF", type: "NGO", aliases: ["MSF", "Medecins Sans Frontieres", "Doctors Without Borders", "Médecins Sans Frontières en Suisse", "MSF Switzerland", "Médecins Sans Frontières Suisse", "Médicos Sin Fronteras"], domains: ["msf.org"] },
  { name: "Save the Children", type: "NGO", aliases: ["Save the Children International", "Save the Children Federation", "Save the Children Federation, Inc.", "Save the Children Fund", "Save the Children UK", "Save the Children US", "Save the Children USA"], domains: ["savethechildren.net", "savethechildren.org", "savethechildren.org.uk"] },
  { name: "International Rescue Committee", short: "IRC", type: "NGO", aliases: ["IRC"], domains: ["rescue.org", "theirc.wd1.myworkdayjobs.com"], logo: { url: "https://www.rescue.org/sites/default/files/2022-08/og-image-logo.png" } },
  { name: "Norwegian Refugee Council", short: "NRC", type: "NGO", aliases: ["NRC"], domains: ["nrc.no"] },
  { name: "Oxfam", type: "NGO", aliases: ["Oxfam International"], domains: ["oxfam.org"] },
  { name: "CARE International", short: "CARE", type: "NGO", aliases: ["CARE"], domains: ["care-international.org", "care.org"] },
  { name: "Danish Refugee Council", short: "DRC", type: "NGO", domains: ["drc.ngo"] },
  // Mercy Corps took the name Prosper Global in September 2026.
  { name: "Prosper Global", type: "NGO", aliases: ["Mercy Corps"], domains: ["prosperglobal.org", "mercycorps.org"] },
  { name: "World Vision", type: "NGO", aliases: ["World Vision International", "WVI"], domains: ["wvi.org", "worldvision.org", "worldvision.wd1.myworkdayjobs.com"] },
  { name: "ACTED", short: "ACTED", type: "NGO", aliases: ["Agency for Technical Cooperation and Development"], domains: ["acted.org"] },
  { name: "IMPACT Initiatives", short: "IMPACT", type: "NGO", aliases: ["IMPACT"], domains: ["impact-initiatives.org"] },
  { name: "CERN", short: "CERN", site: { country: "CH", city: "Geneva" }, type: "International organization", aliases: ["European Organization for Nuclear Research"], domains: ["cern.ch", "careers.cern"] },
  { name: "International Livestock Research Institute", short: "ILRI", type: "International organization", aliases: ["ILRI"], domains: ["ilri.org"] },
  { name: "FHI 360", short: "FHI 360", type: "NGO", aliases: ["FHI360", "Family Health International"], domains: ["fhi360.org"] },
  { name: "Jhpiego", short: "Jhpiego", type: "NGO", domains: ["jhpiego.org"] },
  { name: "ACLED", short: "ACLED", type: "NGO", aliases: ["Armed Conflict Location & Event Data"], domains: ["acleddata.com", "acleddata.bamboohr.com"] },
  { name: "Concern Worldwide", short: "Concern", type: "NGO", aliases: ["Concern"], domains: ["concern.net"] },
  { name: "Médecins du Monde", short: "MdM", type: "NGO", aliases: ["Medecins du Monde", "Doctors of the World"], domains: ["medecinsdumonde.org"] },
  { name: "Drugs for Neglected Diseases initiative", short: "DNDi", type: "NGO", aliases: ["DNDi"], domains: ["dndi.org"] },
  { name: "Blue Ventures", type: "NGO", domains: ["blueventures.org"] },
  { name: "Syrian Center for Media and Freedom of Expression", short: "SCM", type: "NGO" },
  { name: "Pacific Community", short: "SPC", type: "International organization", aliases: ["SPC", "Secretariat of the Pacific Community"], domains: ["spc.int"], logo: { url: "https://www.spc.int/sites/default/files/documents/SPC-CPS-logo_27_stars-2023.svg" } },
  { name: "Asian Disaster Preparedness Center", short: "ADPC", type: "International organization", aliases: ["ADPC"], domains: ["adpc.net"] },
  { name: "Geneva Centre for Security Sector Governance", short: "DCAF", type: "International organization", aliases: ["DCAF"], domains: ["dcaf.ch"] },
  { name: "World Resources Institute", short: "WRI", type: "NGO", aliases: ["WRI"], domains: ["wri.org"] },
  { name: "International Union for Conservation of Nature", short: "IUCN", type: "International organization", aliases: ["IUCN", "International Union for Conservation of Nature (IUCN)"], domains: ["iucn.org"] },
  { name: "European Molecular Biology Laboratory", short: "EMBL", type: "International organization", aliases: ["EMBL", "EMBL-EBI"], domains: ["embl.org", "ebi.ac.uk"] },
  { name: "International Medical Corps", short: "IMC", type: "NGO", aliases: ["IMC"], domains: ["internationalmedicalcorps.org"] },
  { name: "Street Child", type: "NGO", domains: ["street-child.org", "street-child.co.uk"] },
  { name: "Heifer International", short: "Heifer", type: "NGO", domains: ["heifer.org"] },
  { name: "Management Sciences for Health", short: "MSH", type: "NGO", aliases: ["MSH"], domains: ["msh.org"] },
  { name: "Plan International", type: "NGO", domains: ["plan-international.org"] },
  // Employers seen without a name in their feed items (Nov 2026 data audit): recognised by their recruitment site or the name opening the title.
  { name: "ICAO", short: "ICAO", type: "UN system", aliases: ["International Civil Aviation Organization"], domains: ["icao.int"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/ICAO%20logo.svg?width=500" } },
  { name: "Catholic Relief Services", short: "CRS", type: "NGO", aliases: ["CRS"], domains: ["crs.org", "eipn.fa.us2.oraclecloud.com"] },
  { name: "The Global Fund", short: "Global Fund", type: "International organization", aliases: ["Global Fund", "The Global Fund to Fight AIDS, Tuberculosis and Malaria", "Global Fund to Fight AIDS, Tuberculosis and Malaria"], domains: ["theglobalfund.org", "theglobalfund.wd1.myworkdayjobs.com"], logo: { url: "https://www.theglobalfund.org/_Theme/Images/screen_homepage_en.jpg" } },
  { name: "Gates Foundation", short: "Gates Foundation", badge: "BMGF", type: "NGO", aliases: ["BMGF", "Bill & Melinda Gates Foundation", "Bill and Melinda Gates Foundation"], domains: ["gatesfoundation.org", "gatesfoundation.wd1.myworkdayjobs.com"] },
  { name: "Clinton Health Access Initiative", short: "CHAI", type: "NGO", aliases: ["CHAI"], domains: ["clintonhealthaccess.org", "careers-chai.icims.com"] },
  { name: "GIZ", short: "GIZ", type: "International organization", aliases: ["Deutsche Gesellschaft für Internationale Zusammenarbeit"], domains: ["giz.de"] },
  { name: "Agence Française de Développement", short: "AFD", type: "International financial institution", aliases: ["AFD", "French Development Agency"], domains: ["afd.fr", "afd.csod.com"] },
  { name: "ICMPD", short: "ICMPD", type: "International organization", aliases: ["International Centre for Migration Policy Development"], domains: ["icmpd.org"], logo: { url: "https://www.icmpd.org/build/images/logo.svg", start: true } },
  { name: "EUROCONTROL", short: "EUROCONTROL", badge: "ECTL", type: "International organization", domains: ["eurocontrol.int"] },
  { name: "Frontex", short: "Frontex", type: "EU institution", aliases: ["European Border and Coast Guard Agency"], domains: ["frontex.europa.eu"] },
  { name: "EUMETSAT", short: "EUMETSAT", badge: "EUMSAT", site: { country: "DE", city: "Darmstadt" }, type: "International organization", domains: ["eumetsat.int", "eumetsat.jobbase.io"] },
  { name: "Action Against Hunger", type: "NGO", badge: "ACF", aliases: ["Action contre la Faim", "Accion contra el Hambre", "ACF"], domains: ["actionagainsthunger.org", "actioncontrelafaim.org", "acf-e.org"] },
  { name: "Solidarités International", type: "NGO", badge: "SI", aliases: ["Solidarites International", "Solidarités"], domains: ["solidarites.org"] },
  { name: "RTI International", short: "RTI", type: "NGO", aliases: ["RTI"], domains: ["rti.org"] },
  { name: "PATH", short: "PATH", type: "NGO", domains: ["path.org", "path.wd1.myworkdayjobs.com"] },
  { name: "NATO Support and Procurement Agency", short: "NSPA", type: "International organization", aliases: ["NSPA"], domains: ["nspa.nato.int", "nspa-nato.career.emply.com"] },
  { name: "Fusion for Energy", short: "F4E", type: "EU institution", aliases: ["F4E"], domains: ["fusionforenergy.europa.eu", "f4e-jobs.gestmax.eu"] },
  { name: "Terre des hommes", short: "Tdh", type: "NGO", aliases: ["Tdh", "Terre des hommes Foundation"], domains: ["tdh.org", "tdh.ch"] },
  { name: "CIMMYT", short: "CIMMYT", type: "International organization", aliases: ["International Maize and Wheat Improvement Center"], domains: ["cimmyt.org"] },
  { name: "Humanity & Inclusion", short: "HI", type: "NGO", aliases: ["Handicap International", "Humanity and Inclusion"], domains: ["hi.org", "handicap-international.org"] },
  { name: "Amref Health Africa", short: "Amref", type: "NGO", aliases: ["AMREF", "Amref"], domains: ["amref.org"] },
  { name: "Partners In Health", short: "PIH", type: "NGO", aliases: ["PIH"], domains: ["pih.org"] },
  { name: "WWF", short: "WWF", type: "NGO", aliases: ["World Wide Fund for Nature", "World Wildlife Fund"], domains: ["wwf.org", "worldwildlife.org", "panda.org"] },
  { name: "Children's Investment Fund Foundation", short: "CIFF", type: "NGO", aliases: ["CIFF"], domains: ["ciff.org"] },
  { name: "CGIAR", short: "CGIAR", type: "International organization", domains: ["cgiar.org"] },
  { name: "African Union", short: "AU", type: "International organization", aliases: ["AU", "African Union Commission"], domains: ["au.int"], logo: { url: "https://www.au.int/sites/default/files/auweblogo-en-2x.webp" } },
  { name: "Bank for International Settlements", short: "BIS", type: "International financial institution", aliases: ["BIS"], domains: ["bis.org"] },
  { name: "IGAD", short: "IGAD", type: "International organization", aliases: ["Intergovernmental Authority on Development"], domains: ["igad.int"] },
  { name: "ECMWF", short: "ECMWF", badge: "ECMWF", type: "International organization", aliases: ["European Centre for Medium-Range Weather Forecasts"], domains: ["ecmwf.int"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/ECMWF%20logo.svg?width=500", start: true } },
  { name: "WMO", short: "WMO", type: "UN system", aliases: ["World Meteorological Organization"], domains: ["wmo.int"] },
  { name: "IDLO", short: "IDLO", type: "International organization", aliases: ["International Development Law Organization"], domains: ["idlo.int", "careers-idlo.icims.com"] },
  { name: "ALIMA", short: "ALIMA", type: "NGO", aliases: ["The Alliance for International Medical Action"], domains: ["alima.ngo"] },
  { name: "Medair", type: "NGO", domains: ["medair.org"] },
  { name: "Enabel", type: "International organization", aliases: ["Belgian Development Agency"], domains: ["enabel.be"] },
  { name: "WorldFish", type: "International organization", domains: ["worldfishcenter.org"] },
  { name: "Human Rights Watch", short: "HRW", type: "NGO", aliases: ["HRW"], domains: ["hrw.org"] },
  { name: "American Heart Association", short: "AHA", type: "NGO", aliases: ["AHA"], domains: ["heart.org", "heart.jobs"] },
  { name: "Relief International", short: "RI", type: "NGO", domains: ["ri.org", "ri.bamboohr.com"] },
  { name: "European Climate Foundation", short: "ECF", type: "NGO", aliases: ["ECF"], domains: ["europeanclimate.org", "europeanclimatefoundation.occupop-careers.com"] },
  { name: "European Defence Agency", short: "EDA", type: "EU institution", aliases: ["EDA"], domains: ["eda.europa.eu"], logo: { url: "https://www.eda.europa.eu/images/default-source/logos-thumbnails/eda-logo-small.png" } },
  { name: "Centre for Future Generations", short: "CFG", type: "NGO", aliases: ["CFG", "Stichting ICFG"], domains: ["cfg.eu", "stichtingicfg.bamboohr.com"] },
  { name: "Nordic Investment Bank", short: "NIB", type: "International financial institution", aliases: ["NIB"], domains: ["nib.int"] },
  { name: "Agora Industry", type: "NGO", aliases: ["Agora"], domains: ["agora-industry.org"] },
  // EU agencies and bodies and other employers seen without a name (Dec 2026): recognised by their career site or
  // their name in the title. Acronyms that are also common words or other things (ETF, ERA, EMA, FRA, EEA, EBA, SRB,
  // ELA) are only badges, never matched on their own.
  { name: "Europol", short: "Europol", type: "EU institution", aliases: ["European Union Agency for Law Enforcement Cooperation"], domains: ["europol.europa.eu"], site: { country: "NL", city: "The Hague" } },
  { name: "Eurojust", short: "Eurojust", type: "EU institution", aliases: ["European Union Agency for Criminal Justice Cooperation"], domains: ["eurojust.europa.eu"], site: { country: "NL", city: "The Hague" } },
  { name: "European Union Agency for Asylum", short: "EUAA", type: "EU institution", aliases: ["EUAA", "European Asylum Support Office", "EASO"], domains: ["euaa.europa.eu"], logo: { url: "https://www.euaa.europa.eu/themes/custom/euaa/logo.png" } },
  { name: "eu-LISA", short: "eu-LISA", badge: "LISA", type: "EU institution", aliases: ["EU-LISA", "EU LISA", "euLISA", "European Union Agency for the Operational Management of Large-Scale IT Systems in the Area of Freedom, Security and Justice", "European Union Agency for the Operational Management of Large-Scale IT Systems"], domains: ["eulisa.europa.eu"] },
  { name: "European Medicines Agency", badge: "EMA", type: "EU institution", domains: ["ema.europa.eu"], site: { country: "NL", city: "Amsterdam" }, logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/EMAseal.png?width=500" } },
  { name: "European Food Safety Authority", short: "EFSA", type: "EU institution", aliases: ["EFSA"], domains: ["efsa.europa.eu"], site: { country: "IT", city: "Parma" } },
  { name: "European Chemicals Agency", short: "ECHA", type: "EU institution", aliases: ["ECHA"], domains: ["echa.europa.eu"], site: { country: "FI", city: "Helsinki" } },
  { name: "European Union Aviation Safety Agency", short: "EASA", type: "EU institution", aliases: ["EASA", "European Aviation Safety Agency"], domains: ["easa.europa.eu"] },
  { name: "European Banking Authority", badge: "EBA", type: "EU institution", domains: ["eba.europa.eu"], site: { country: "FR", city: "Paris" }, logo: { url: "https://www.eba.europa.eu/themes/eba_theme/templates/components/site-logo/images/EBA-logo.svg" } },
  { name: "European Securities and Markets Authority", short: "ESMA", type: "EU institution", aliases: ["ESMA"], domains: ["esma.europa.eu", "esmacareers.adequasys.com"], site: { country: "FR", city: "Paris" }, logo: { url: "https://www.esma.europa.eu/themes/custom/esma_webst_theme/assets/images/ESMALogo.png", start: true } },
  { name: "European Insurance and Occupational Pensions Authority", short: "EIOPA", type: "EU institution", aliases: ["EIOPA"], domains: ["eiopa.europa.eu"], site: { country: "DE", city: "Frankfurt am Main" } },
  { name: "European Environment Agency", badge: "EEA", type: "EU institution", domains: ["eea.europa.eu"], site: { country: "DK", city: "Copenhagen" } },
  { name: "ENISA", short: "ENISA", type: "EU institution", aliases: ["European Union Agency for Cybersecurity"], domains: ["enisa.europa.eu"], logo: { url: "https://www.enisa.europa.eu/sites/default/files/enisa-logo.svg" } },
  { name: "EU-OSHA", short: "EU-OSHA", badge: "OSHA", type: "EU institution", aliases: ["European Agency for Safety and Health at Work"], domains: ["osha.europa.eu"], site: { country: "ES", city: "Bilbao" }, logo: { url: "https://osha.europa.eu/sites/default/files/2025-01/EN_OSHA_Logo_Small%20Scale_RGB.svg", start: true } },
  { name: "Eurofound", short: "Eurofound", type: "EU institution", aliases: ["European Foundation for the Improvement of Living and Working Conditions"], domains: ["eurofound.europa.eu"], site: { country: "IE", city: "Dublin" } },
  { name: "European Centre for Disease Prevention and Control", short: "ECDC", type: "EU institution", aliases: ["ECDC"], domains: ["ecdc.europa.eu"], site: { country: "SE", city: "Stockholm" } },
  { name: "European Institute for Gender Equality", short: "EIGE", type: "EU institution", aliases: ["EIGE"], domains: ["eige.europa.eu"], site: { country: "LT", city: "Vilnius" } },
  { name: "EU Agency for Fundamental Rights", badge: "FRA", type: "EU institution", aliases: ["European Union Agency for Fundamental Rights"], domains: ["fra.europa.eu"], site: { country: "AT", city: "Vienna" }, logo: { url: "https://fra.europa.eu/themes/custom/fra_foundation/logo.svg" } },
  { name: "European Training Foundation", badge: "ETF", type: "EU institution", domains: ["etf.europa.eu"], site: { country: "IT", city: "Turin" } },
  { name: "European Union Drugs Agency", short: "EUDA", type: "EU institution", aliases: ["EUDA", "EMCDDA", "European Monitoring Centre for Drugs and Drug Addiction"], domains: ["euda.europa.eu", "emcdda.europa.eu"], site: { country: "PT", city: "Lisbon" } },
  { name: "European Labour Authority", badge: "ELA", type: "EU institution", domains: ["ela.europa.eu"], site: { country: "SK", city: "Bratislava" }, logo: { url: "https://www.ela.europa.eu/themes/custom/ela_theme/images/logo.svg" } },
  { name: "EU Agency for Railways", badge: "ERA", type: "EU institution", aliases: ["European Union Agency for Railways"], domains: ["era.europa.eu"], logo: { url: "https://www.era.europa.eu/sites/default/files/styles/medium/public/2025-01/euar-rgb-300dpi.png.png?itok=kDyc1NFH" } },
  { name: "European Fisheries Control Agency", short: "EFCA", type: "EU institution", aliases: ["EFCA"], domains: ["efca.europa.eu"], site: { country: "ES", city: "Vigo" } },
  { name: "EU Agency for the Space Programme", short: "EUSPA", type: "EU institution", aliases: ["EUSPA", "European Union Agency for the Space Programme"], domains: ["euspa.europa.eu"] },
  { name: "Single Resolution Board", badge: "SRB", type: "EU institution", domains: ["srb.europa.eu"], site: { country: "BE", city: "Brussels" }, logo: { url: "https://www.srb.europa.eu/themes/custom/srbtheme/logo.svg" } },
  { name: "EU Intellectual Property Office", short: "EUIPO", type: "EU institution", aliases: ["EUIPO", "European Union Intellectual Property Office"], domains: ["euipo.europa.eu"], site: { country: "ES", city: "Alicante" } },
  { name: "European Court of Auditors", badge: "ECA", type: "EU institution", domains: ["eca.europa.eu"], site: { country: "LU", city: "Luxembourg" } },
  { name: "European Parliament", type: "EU institution", badge: "EP", domains: ["europarl.europa.eu"] },
  { name: "Council of the European Union", type: "EU institution", badge: "CONS", aliases: ["Council of the EU", "General Secretariat of the Council"], domains: ["consilium.europa.eu"] },
  { name: "Court of Justice of the European Union", short: "CJEU", type: "EU institution", aliases: ["CJEU", "Court of Justice of the EU"], domains: ["curia.europa.eu"], site: { country: "LU", city: "Luxembourg" } },
  { name: "European Economic and Social Committee", short: "EESC", type: "EU institution", aliases: ["EESC"], domains: ["eesc.europa.eu"], site: { country: "BE", city: "Brussels" } },
  { name: "European Committee of the Regions", badge: "CoR", type: "EU institution", aliases: ["Committee of the Regions"], domains: ["cor.europa.eu"], site: { country: "BE", city: "Brussels" } },
  { name: "European Data Protection Supervisor", short: "EDPS", type: "EU institution", aliases: ["EDPS"], domains: ["edps.europa.eu"] },
  { name: "ACER", short: "ACER", type: "EU institution", aliases: ["European Union Agency for the Cooperation of Energy Regulators"], domains: ["acer.europa.eu"], site: { country: "SI", city: "Ljubljana" } },
  { name: "CEPOL", short: "CEPOL", type: "EU institution", aliases: ["European Union Agency for Law Enforcement Training"], domains: ["cepol.europa.eu"], site: { country: "HU", city: "Budapest" } },
  { name: "Anti-Money Laundering Authority", short: "AMLA", type: "EU institution", aliases: ["AMLA", "Authority for Anti-Money Laundering and Countering the Financing of Terrorism"], domains: ["amla.europa.eu", "amla.gestmax.eu"], site: { country: "DE", city: "Frankfurt am Main" } },
  { name: "EU Satellite Centre", short: "SatCen", type: "EU institution", aliases: ["European Union Satellite Centre"], domains: ["satcen.europa.eu"], site: { country: "ES", city: "Torrejón de Ardoz" } },
  { name: "Translation Centre for the Bodies of the EU", short: "CdT", type: "EU institution", aliases: ["CDT", "Translation Centre for the Bodies of the European Union"], domains: ["cdt.europa.eu"], site: { country: "LU", city: "Luxembourg" }, logo: { url: "https://www.cdt.europa.eu/themes/custom/cdt_theme/logo.svg" } },
  { name: "Community Plant Variety Office", short: "CPVO", type: "EU institution", aliases: ["CPVO"], domains: ["cpvo.europa.eu"], site: { country: "FR", city: "Angers" }, logo: { url: "https://cpvo.europa.eu/themes/custom/cpvo_foundation/images/logo-en.png", start: true } },
  { name: "United Nations University", short: "UNU", type: "UN system", aliases: ["UNU"], domains: ["unu.edu"], logo: { url: "https://unu.edu/images/unu-logo.svg", start: true } },
  { name: "UNITAR", short: "UNITAR", type: "UN system", aliases: ["United Nations Institute for Training and Research"], domains: ["unitar.org"] },
  { name: "International Maritime Organization", short: "IMO", type: "UN system", aliases: ["IMO"], domains: ["imo.org"], site: { country: "GB", city: "London" } },
  { name: "Cedefop", short: "Cedefop", type: "EU institution", aliases: ["European Centre for the Development of Vocational Training"], domains: ["cedefop.europa.eu"], site: { country: "GR", city: "Thessaloniki" } },
  { name: "European University Institute", short: "EUI", type: "EU institution", aliases: ["EUI"], domains: ["eui.eu"], site: { country: "IT", city: "Florence" } },
  { name: "International Criminal Court", badge: "ICC", type: "International organization", aliases: ["Cour pénale internationale"], domains: ["icc-cpi.int"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/International%20Criminal%20Court%20logo.svg?width=500" } },
  { name: "UNRISD", short: "UNRISD", type: "UN system", aliases: ["United Nations Research Institute for Social Development"], domains: ["unrisd.org"], site: { country: "CH", city: "Geneva" } },
  { name: "European Southern Observatory", short: "ESO", type: "International organization", aliases: ["ESO"], domains: ["eso.org"], logo: { url: "https://commons.wikimedia.org/wiki/Special:FilePath/European%20Southern%20Observatory%20(ESO)%20logo.svg?width=500" } },
  // Employers seen without an organization type or without a name (Dec 2026).
  { name: "European Public Prosecutor's Office", short: "EPPO", type: "EU institution", aliases: ["EPPO", "European Public Prosecutors Office", "European Public Prosecutor’s Office"], domains: ["eppo.europa.eu"], site: { country: "LU", city: "Luxembourg" } },
  { name: "European Investment Fund", short: "EIF", type: "International financial institution", aliases: ["EIF"], domains: ["eif.org"], site: { country: "LU", city: "Luxembourg" } },
  { name: "UNFCCC", short: "UNFCCC", type: "UN system", aliases: ["United Nations Framework Convention on Climate Change", "UN Climate Change", "UN Climate Change Secretariat"], domains: ["unfccc.int"] },
  { name: "UNICC", short: "UNICC", type: "UN system", aliases: ["United Nations International Computing Centre", "UN International Computing Centre", "International Computing Centre"], domains: ["unicc.org"] },
  { name: "Global Health EDCTP3 Joint Undertaking", short: "Global Health EDCTP3", badge: "EDCTP", type: "EU institution", aliases: ["GHEDCTP3", "GH EDCTP3", "Global Health EDCTP3", "EDCTP3", "Global Health EDCTP3 JU"], domains: ["global-health-edctp3.europa.eu"], site: { country: "BE", city: "Brussels" } },
];
