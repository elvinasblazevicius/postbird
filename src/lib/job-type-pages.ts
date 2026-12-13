/**
 * Landing pages by kind of post (/internships, /consultancies, /volunteer-roles,
 * /traineeships-and-fellowships), built on the contract-type filter (JOB_TYPES in src/lib/jobs.ts),
 * so each lists exactly what /jobs?type=… lists. Like every landing page they are offered to search
 * engines only with enough vacancies (landingMetadata, the sitemap).
 */
import type { JOB_TYPES } from "@/lib/jobs";

type JobType = (typeof JOB_TYPES)[number];

export type JobTypePage = {
  path: string;
  /** The contract types the page is fixed to. */
  types: JobType[];
  /** Page heading and breadcrumb. */
  title: string;
  /** Short name in lists of links ("Internships"). */
  label: string;
  metaTitle: string;
  /** For the description: "{N} open {noun} at UN agencies…". */
  noun: [one: string, many: string];
  /** Two plain sentences about this kind of post; nothing the site's guides don't say. */
  intro: string;
  /** For "Get an email when new … vacancies are posted". */
  alertNoun: string;
  /** While the page has no listings: "We don't list any {emptyName} right now." */
  emptyName: string;
  /** The site's guides for this kind of post. */
  guides: { href: string; label: string }[];
};

export const JOB_TYPE_PAGES: JobTypePage[] = [
  {
    path: "/internships",
    types: ["Internship"],
    title: "Internships",
    label: "Internships",
    metaTitle: "Internships at the UN and international organizations",
    noun: ["internship", "internships"],
    intro: "Internships at UN agencies and other international organizations, each linked to the employer's own posting. Whether an internship is paid depends on the organization, so check the terms before you apply.",
    alertNoun: "internship",
    emptyName: "internships",
    guides: [{ href: "/guides/un-internships", label: "UN internships: which are paid and who can apply" }],
  },
  {
    path: "/consultancies",
    types: ["Consultancy"],
    title: "Consultancies",
    label: "Consultancies",
    metaTitle: "Consultancies at the UN and international organizations",
    noun: ["consultancy", "consultancies"],
    intro: "Consultancies and individual contracts: assignments for specialists, usually paid by fee rather than salary. Some are home-based; the posting says where the work is done and how to send your offer.",
    alertNoun: "consultancy",
    emptyName: "consultancies",
    guides: [{ href: "/guides/how-to-get-a-un-job", label: "The main ways into the UN" }],
  },
  {
    path: "/volunteer-roles",
    types: ["Volunteer"],
    title: "Volunteer roles",
    label: "Volunteer roles",
    metaTitle: "UN Volunteer and other volunteer roles at international organizations",
    noun: ["volunteer role", "volunteer roles"],
    intro: "UN Volunteer assignments and other volunteer roles at international organizations. UN Volunteers receive a living allowance and apply through the UN Volunteers programme's own platform.",
    alertNoun: "volunteer",
    emptyName: "volunteer roles",
    guides: [{ href: "/guides/un-volunteers", label: "UN Volunteers: assignments, allowances and how to apply" }],
  },
  {
    path: "/traineeships-and-fellowships",
    types: ["Traineeship", "Fellowship"],
    title: "Traineeships and fellowships",
    label: "Traineeships and fellowships",
    metaTitle: "Traineeships and fellowships at international organizations",
    noun: ["traineeship or fellowship", "traineeships and fellowships"],
    intro: "Traineeships and fellowships at international organizations: programmes of a fixed length that combine work with learning. Each sets its own eligibility rules, allowance and application dates, so read the posting closely.",
    alertNoun: "traineeship and fellowship",
    emptyName: "traineeships or fellowships",
    guides: [
      { href: "/guides/eu-blue-book-traineeship", label: "The EU Blue Book traineeship" },
      { href: "/guides/un-internships", label: "UN internships" },
    ],
  },
];

export function jobTypePage(path: string): JobTypePage {
  return JOB_TYPE_PAGES.find((p) => p.path === path)!;
}

/** The page that lists a vacancy's contract type ("Internship" → /internships), if there is one. */
export function jobTypePageFor(jobType: string | null | undefined): JobTypePage | undefined {
  return jobType ? JOB_TYPE_PAGES.find((p) => (p.types as string[]).includes(jobType)) : undefined;
}
