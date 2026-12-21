import { isLocalOnly } from "@/lib/grades";
import type { JobListItem } from "@/lib/jobs";
import { CONSULT_TITLE, INTERN_TITLE, VOLUNTEER_TITLE } from "@/lib/title-patterns";

/**
 * SafetyWing pays 10% of Nomad Insurance Essential and Complete purchases, renewals included, for up to a year.
 * Wise (affiliate programme on Partnerize, EUR payouts) pays per new customer who makes a cross-currency transfer.
 *
 * Partner (affiliate) offers: at most one per vacancy page, chosen by what the vacancy is
 * (src/components/partner-card.tsx), never in emails, and hidden from Premium members. Links are
 * the partners' own tracking links from Nueva Nova LLC's affiliate accounts. Partners' rules:
 * SafetyWing, italki and Wise allow no paid advertising of their links (so never in Meta ads, and Meta ads never point
 * straight to a partner). Wise also forbids comparison claims against competitors without its approval, so its copy says
 * only what Wise does (mid-market rate, a fee shown upfront), never "cheaper than banks".
 */
export type Partner = {
  id: string;
  name: string;
  href: string;
  /** The headline and one line, worded for this vacancy. */
  /** Its two lines for this vacancy; `inList` when shown among search results (it then sits between vacancies, not on one). */
  copy: (job: PartnerJob, inList?: boolean) => { title: string; text: string };
  cta: string;
  /** An icon for the banner (src/components/partner-card.tsx). */
  icon?: "shield" | "exchange";
  /**
   * The partner's own banner, shown unchanged in place of the icon and button (the whole banner is the link): a wide one
   * from 640px up and a smaller one on phones, both in public/partners. Partners' terms forbid changing their creatives,
   * so these files are never edited, cropped or re-coloured; only scaled to fit.
   */
  banner?: { wide: string; narrow: string; alt: string; wideSize: [number, number]; narrowSize: [number, number] };
  /** The partner's own square logo tile (unchanged), for the one-line offer inside search results. */
  logo?: string;
  /** A code for the partner's checkout, and what it gives (an "audience reward" made in the partner's dashboard). */
  offer?: { code: string; text: string; how: string[] };
  /** The partner's own logo mark (unchanged, transparent), shown on a circle in place of the icon: white, or markBg. */
  mark?: string;
  markBg?: string;
  /** Does this vacancy call for this offer? */
  fits: (job: PartnerJob) => boolean;
  /** Is it this vacancy's best offer, ahead of the list order (partnerFor)? */
  first?: (job: PartnerJob) => boolean;
};
export type PartnerJob = Pick<JobListItem, "title" | "job_type" | "is_remote" | "local_only"> & { grade?: string | null; country_code?: string | null };

// The SQL patterns (src/lib/jobs.ts) in JavaScript: Postgres word edges \m and \M become \b.
const jsWords = (pg: string) => new RegExp(pg.replace(/\\[mM]/g, "\\b"), "i");
const CONSULT = jsWords(CONSULT_TITLE);
const VOLUNTEER = jsWords(VOLUNTEER_TITLE);
const INTERN = jsWords(INTERN_TITLE);
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");
const isIntern = (j: PartnerJob) => ["Internship", "Traineeship"].includes(j.job_type ?? "") || INTERN.test(fold(j.title));
const isVolunteer = (j: PartnerJob) => j.job_type === "Volunteer" || VOLUNTEER.test(fold(j.title));
const isConsult = (j: PartnerJob) => j.job_type === "Consultancy" || CONSULT.test(fold(j.title));

/**
 * Countries where Wise says it doesn't offer its services (wise.com/help/articles/2978049, read 18 Dec 2026). Wise also
 * excludes the Crimea, Donetsk, Luhansk, Kherson and Zaporizhzhia regions of Ukraine, which a country code can't tell apart.
 */
/**
 * Countries where SafetyWing's offer is left out. Nomad Insurance Essential doesn't cover Cuba or Iran ("Nomad Insurance
 * Essential: Where Am I Covered?"), and SafetyWing says Essential "does not provide adequate coverage" in travel-warning
 * zones or areas of war, armed conflict or terrorism, which its exclusions list also excludes (SafetyWing help centre,
 * read 20 Dec 2026). So no insurance offer for posts in countries at war or under do-not-travel warnings, where many UN
 * vacancies are.
 */
const SW_UNSUITED = new Set(["AF", "BF", "BY", "CD", "CF", "CU", "HT", "IQ", "IR", "KP", "LY", "ML", "MM", "NE", "PS", "RU", "SD", "SO", "SS", "SY", "UA", "VE", "YE"]);

const WISE_UNSUPPORTED = new Set(["AF", "BY", "BI", "CF", "TD", "CG", "CD", "CU", "ER", "IR", "IQ", "KP", "LY", "MM", "SO", "SS", "RU", "SD", "SY", "YE", "VE"]);

export const PARTNERS: Partner[] = [
  {
    id: "safetywing",
    name: "SafetyWing",
    href: "https://safetywing.com/nomad-insurance?referenceID=24920804&campaign=campaign&utm_campaign=campaign&utm_source=24920804&utm_medium=Ambassador",
    icon: "shield",
    // SafetyWing's own standalone feather mark, white, as SafetyWing publishes it (webinar.safetywing.com/hubfs/
    // SafetyWing-feather-light-1.png, 40 x 78, the mark of its favicon), unchanged, on a circle in SafetyWing's navy
    // (#273C49, from its own logo). The ambassador dashboard offers no logo files (checked 20 Dec 2026).
    mark: "/partners/safetywing-feather-white.png",
    markBg: "#273C49",
    // Interns and consultants are not staff, so the organization's staff health insurance doesn't cover them. For other
    // posts it's described as what it is, travel medical insurance for the unexpected (staff usually get the employer's
    // health insurance once they start). Nomad Insurance covers people outside their home country, so the remote wording
    // says "while you travel".
    copy: (j, inList) => isIntern(j)
      ? { title: "Travel medical insurance for your internship", text: "Most internships ask you to bring your own. SafetyWing covers medical care abroad, paid every 4 weeks." }
      : isConsult(j)
        ? { title: "Travel medical insurance for your consultancy", text: "Consultants usually arrange their own. SafetyWing covers medical care abroad, paid every 4 weeks." }
        : j.is_remote
          ? { title: "Working remotely while you travel?", text: "SafetyWing's travel medical insurance covers unexpected illness and injury outside your home country, paid every 4 weeks." }
          : { title: inList ? "Traveling abroad for work?" : "Traveling for this job?", text: "SafetyWing's travel medical insurance covers unexpected illness and injury abroad, paid every 4 weeks." },
    cta: "Check prices",
    // SafetyWing's reward rules (ambassador dashboard, 7 Dec 2026): new accounts only, entered before signing up through
    // the pink camera on the Nomad Insurance page, 28-day or annual Essential plans, and the add-on renews as paid after 8 weeks.
    offer: {
      code: "193COVER",
      text: "8 weeks of free electronics theft cover for new members",
      how: [
        "On SafetyWing's Nomad Insurance page, tap the pink camera icon and enter the code before you create your account.",
        "It works on the 28-day and annual Nomad Insurance Essential plans, for people who have never had a SafetyWing account.",
        "After the 8 free weeks, the electronics theft cover renews as a paid add-on.",
      ],
    },
    // Every post open to people from abroad, and remote work, except local-only posts (people at home: the site's
    // "local-only" rule by the vacancy text, grade or title, src/lib/grades.ts) and remote internships and volunteering
    // (often unpaid, done from home), and posts in countries it doesn't fit (SW_UNSUITED).
    fits: (j) =>
      !isLocalOnly({ ...j, grade: j.grade ?? null }) &&
      !(j.is_remote && (isIntern(j) || isVolunteer(j))) &&
      (Boolean(j.is_remote) || !SW_UNSUITED.has((j.country_code ?? "").toUpperCase())),
    // On a vacancy page (one offer), SafetyWing comes first for consultancies and internships abroad, which need their own cover.
    first: (j) => !j.is_remote && (isIntern(j) || isConsult(j)),
  },
  {
    id: "wise",
    name: "Wise",
    href: "https://wise.prf.hn/click/camref:1100l6AvfG",
    icon: "exchange",
    // Wise's own creatives from Partnerize (Content, campaign "Wise - Commission payout currency EUR"), English, downloaded
    // 18 Dec 2026: creativeref 1011l163199 (1456 x 180) and 1101l162768 (600 x 450). Kept unchanged.
    banner: {
      wide: "/partners/wise-1456x180.png",
      narrow: "/partners/wise-600x450.png",
      alt: "Wise: get the mid-market exchange rate and fair fees. Send money.",
      wideSize: [1456, 180],
      narrowSize: [600, 450],
    },
    // Wise's own 300 x 300 logo tile from Partnerize (creativeref 1101l162779), unchanged.
    logo: "/partners/wise-icon-300.png",
    // International posts and remote contracts with these employers are usually paid in US dollars, euros or Swiss francs,
    // often not the currency people live or send money home in. On a vacancy page (one offer) it comes after SafetyWing's
    // consultancies and internships and before SafetyWing for everything else.
    copy: (j, inList) => j.is_remote
      ? { title: "Paid in another currency?", text: "Remote contracts with international organizations are often paid in US dollars, euros or Swiss francs." }
      : { title: inList ? "Moving abroad for work?" : "Moving for this job?", text: "International posts are often paid in US dollars, euros or Swiss francs." },
    cta: "See how Wise works",
    // Anything not limited to people already in the country (posts abroad and remote work), except remote internships
    // and volunteering, which are often unpaid, and posts in countries where Wise doesn't offer its services (someone
    // moving there couldn't use it).
    fits: (j) =>
      !isLocalOnly({ ...j, grade: j.grade ?? null }) &&
      !(j.is_remote && (isIntern(j) || isVolunteer(j))) &&
      (Boolean(j.is_remote) || !WISE_UNSUPPORTED.has((j.country_code ?? "").toUpperCase())),
  },
];

/** The SafetyWing plan with full health cover, for a guide on longer contracts. */
export const SAFETYWING_COMPLETE =
  "https://explore.safetywing.com/nomad-insurance-complete?selectedPlan=NOMAD_INSURANCE_COMPLETE&referenceID=24920804&campaign=campaign&utm_campaign=campaign&utm_source=24920804&utm_medium=Ambassador";

/**
 * The one offer for a vacancy page: a partner whose `first` rule picks this vacancy, otherwise the first that fits in the
 * order Wise, SafetyWing (so SafetyWing for consultancies and internships abroad, Wise for other posts abroad and remote
 * work, SafetyWing where Wise isn't offered). Search results instead show each partner after a vacancy it fits (fits).
 */
export function partnerFor(job: PartnerJob): Partner | null {
  return PARTNERS.find((p) => p.first?.(job) && p.fits(job)) ?? PAGE_ORDER.map(partnerById).find((p) => p?.fits(job)) ?? null;
}
const PAGE_ORDER = ["wise", "safetywing"];

export function partnerById(id: string): Partner | undefined {
  return PARTNERS.find((p) => p.id === id);
}
