import { CONSULT_TITLE, INTERN_TITLE, type JobListItem } from "@/lib/jobs";

/**
 * Partner (affiliate) offers: at most one per vacancy page, chosen by what the vacancy is
 * (src/components/partner-card.tsx), never in emails, and hidden from Premium members. Links are
 * the partners' own tracking links from Nueva Nova LLC's affiliate accounts. Partners' rules:
 * SafetyWing and italki allow no paid advertising of their links (so never in Meta ads).
 */
export type Partner = {
  id: string;
  name: string;
  href: string;
  title: string;
  text: string;
  cta: string;
  /** A code for the partner's checkout, and what it gives (an "audience reward" made in the partner's dashboard). */
  offer?: { code: string; text: string };
  /** Does this vacancy call for this offer? */
  fits: (job: Pick<JobListItem, "title" | "job_type" | "is_remote" | "local_only">) => boolean;
};

// The SQL patterns (src/lib/jobs.ts) in JavaScript: Postgres word edges \m and \M become \b.
const jsWords = (pg: string) => new RegExp(pg.replace(/\\[mM]/g, "\\b"), "i");
const CONSULT = jsWords(CONSULT_TITLE);
const INTERN = jsWords(INTERN_TITLE);
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");

export const PARTNERS: Partner[] = [
  {
    id: "safetywing",
    name: "SafetyWing",
    href: "https://safetywing.com/nomad-insurance?referenceID=24920804&campaign=campaign&utm_campaign=campaign&utm_source=24920804&utm_medium=Ambassador",
    title: "Health cover for consultants and interns",
    text: "Consultants and interns usually arrange their own health insurance. SafetyWing covers medical care while you work abroad, paid every 4 weeks.",
    cta: "See SafetyWing plans",
    offer: { code: "FREEELECTRONICSCOVER", text: "8 weeks of electronics theft cover free, for new Nomad Insurance Essential members" },
    // Consultancies and internships abroad: not local-only posts (people at home) or remote work.
    fits: (j) => !j.local_only && !j.is_remote &&
      (["Consultancy", "Internship", "Traineeship"].includes(j.job_type ?? "") || CONSULT.test(fold(j.title)) || INTERN.test(fold(j.title))),
  },
];

/** The SafetyWing plan with full health cover, for a guide on longer contracts. */
export const SAFETYWING_COMPLETE =
  "https://explore.safetywing.com/nomad-insurance-complete?selectedPlan=NOMAD_INSURANCE_COMPLETE&referenceID=24920804&campaign=campaign&utm_campaign=campaign&utm_source=24920804&utm_medium=Ambassador";

export function partnerFor(job: Parameters<Partner["fits"]>[0]): Partner | null {
  return PARTNERS.find((p) => p.fits(job)) ?? null;
}
