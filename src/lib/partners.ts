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
  /** The headline and one line, worded for this vacancy. */
  copy: (job: PartnerJob) => { title: string; text: string };
  cta: string;
  /** An icon for the banner (src/components/partner-card.tsx). */
  icon?: "shield";
  /** A code for the partner's checkout, and what it gives (an "audience reward" made in the partner's dashboard). */
  offer?: { code: string; text: string };
  /** Does this vacancy call for this offer? */
  fits: (job: PartnerJob) => boolean;
};
export type PartnerJob = Pick<JobListItem, "title" | "job_type" | "is_remote" | "local_only">;

// The SQL patterns (src/lib/jobs.ts) in JavaScript: Postgres word edges \m and \M become \b.
const jsWords = (pg: string) => new RegExp(pg.replace(/\\[mM]/g, "\\b"), "i");
const CONSULT = jsWords(CONSULT_TITLE);
const INTERN = jsWords(INTERN_TITLE);
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");
const isIntern = (j: PartnerJob) => ["Internship", "Traineeship"].includes(j.job_type ?? "") || INTERN.test(fold(j.title));
const isConsult = (j: PartnerJob) => j.job_type === "Consultancy" || CONSULT.test(fold(j.title));

export const PARTNERS: Partner[] = [
  {
    id: "safetywing",
    name: "SafetyWing",
    href: "https://safetywing.com/nomad-insurance?referenceID=24920804&campaign=campaign&utm_campaign=campaign&utm_source=24920804&utm_medium=Ambassador",
    icon: "shield",
    // Interns and consultants are not staff, so the organization's staff health insurance doesn't cover them.
    copy: (j) => isIntern(j)
      ? { title: "Health insurance for your internship", text: "Most internships ask you to bring your own. SafetyWing covers medical care abroad, paid every 4 weeks." }
      : { title: "Health insurance for your consultancy", text: "Consultants usually arrange their own. SafetyWing covers medical care abroad, paid every 4 weeks." },
    cta: "Check prices",
    offer: { code: "193COVER", text: "8 weeks of free electronics theft cover for new members" },
    // Consultancies and internships abroad: not local-only posts (people at home) or remote work.
    fits: (j) => !j.local_only && !j.is_remote && (isIntern(j) || isConsult(j)),
  },
];

/** The SafetyWing plan with full health cover, for a guide on longer contracts. */
export const SAFETYWING_COMPLETE =
  "https://explore.safetywing.com/nomad-insurance-complete?selectedPlan=NOMAD_INSURANCE_COMPLETE&referenceID=24920804&campaign=campaign&utm_campaign=campaign&utm_source=24920804&utm_medium=Ambassador";

export function partnerFor(job: PartnerJob): Partner | null {
  return PARTNERS.find((p) => p.fits(job)) ?? null;
}
