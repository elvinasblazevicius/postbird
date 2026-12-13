/**
 * Google's job markup (schema.org JobPosting) for a vacancy page, and the gate in front of it.
 *
 * Google's rules (developers.google.com/search/docs/appearance/structured-data/job-posting):
 * "Incomplete job descriptions are not allowed" and can cost a site its place in job results, an
 * expired vacancy must not carry the markup, and a vacancy at several addresses is marked up on its
 * canonical one only. So the markup goes out only for an open, listed vacancy whose page shows the
 * employer's full text (isFullDescription); every other page has none. Pure, so it is unit-tested.
 */
import { countryByCode } from "@/config/countries";
import { knownOrg } from "@/lib/recruitment-system";

/** The fewest characters of plain text a description needs to count as the full text. */
export const FULL_DESCRIPTION_MIN_CHARS = 1200;
/** Of those, the fewest that must be running text (sentences and bullets), not "Label: value" fields. */
export const FULL_DESCRIPTION_MIN_PROSE = 800;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const tidy = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/[\s ​]+/g, " ").trim();

/** The description's text block by block (paragraphs, list items, table cells, lines), without tags. */
export function descriptionBlocks(html: string): string[] {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .split(/<\/?(?:p|div|li|ul|ol|br|tr|td|th|table|tbody|thead|h[1-6]|section|article|blockquote|dd|dt|dl|hr)\b[^>]*>|\n/gi)
    .map(tidy)
    .filter(Boolean);
}

/** The description as plain text. */
export function descriptionText(html: string): string {
  return descriptionBlocks(html).join(" ");
}

/** "Staffing Exercise : undefined", "Grade: P-3", "Duty station: Geneva": a field, not a sentence of the description. */
const FIELD_LINE = /^[^:.!?]{1,40}:\s*[^.!?]{0,80}$/;
/** A label inside a line of several fields ("Contract Type: continuing Term Duration: Open-Ended"). */
const INLINE_LABEL = /(?:^|\s)[A-Z][\w/&-]*(?:\s[\w/&-]+){0,3}\s?:\s/g;

/** Whether a block is running text: at least six words, and not a field or a run of fields. */
function isProse(block: string): boolean {
  if (block.split(" ").length < 6 || FIELD_LINE.test(block)) return false;
  const labels = block.match(INLINE_LABEL)?.length ?? 0;
  return !(labels >= 4 && block.length / labels < 90);
}

/**
 * Whether this is a real, full job description: at least FULL_DESCRIPTION_MIN_CHARS of plain text,
 * most of it running text (not just a list of fields), and no "undefined" left by a broken source
 * page. A one-sentence summary, a text cut off after a few lines and a block of fields all fail.
 */
export function isFullDescription(html: string | null | undefined): boolean {
  if (!html) return false;
  const blocks = descriptionBlocks(html);
  const text = blocks.join(" ");
  if (text.length < FULL_DESCRIPTION_MIN_CHARS) return false;
  if (/\bundefined\b/i.test(text)) return false;
  const prose = blocks.filter(isProse).reduce((n, b) => n + b.length, 0);
  return prose >= FULL_DESCRIPTION_MIN_PROSE;
}

/** Google's employmentType values for the contract types that have one. Others (fixed-term, fellowship) are left out: full or part time isn't known. */
const EMPLOYMENT_TYPE: Record<string, string> = {
  Internship: "INTERN",
  Traineeship: "INTERN",
  Consultancy: "CONTRACTOR",
  Temporary: "TEMPORARY",
  Volunteer: "VOLUNTEER",
  "Part-time": "PART_TIME",
};

export type JobPostingInput = {
  title: string;
  org_name: string | null;
  org_short: string | null;
  description_html: string | null;
  content_policy: string;
  published_at: Date | null;
  first_seen_at: Date;
  deadline: string | null;
  job_type: string | null;
  reference: string | null;
  city: string | null;
  country_code: string | null;
  is_remote: boolean | null;
  is_demo: boolean;
  held: boolean;
};

/**
 * The JobPosting for a vacancy page, or null when the page must not carry one:
 * - not open, held, a demo listing, or an older copy of a vacancy listed again (`listed` false);
 * - no employer, or a description that isn't the employer's full text (isFullDescription);
 * - no country: Google requires addressCountry for a place of work, and at least one country
 *   applicants may work from for a remote job.
 * `url` is the page's absolute address; `open` and `listed` come from the page.
 */
export function jobPostingLd(job: JobPostingInput, opts: { url: string; open: boolean; listed: boolean }): Record<string, unknown> | null {
  if (!opts.open || !opts.listed || job.held || job.is_demo || !job.org_name) return null;
  if (job.content_policy !== "full" || !isFullDescription(job.description_html)) return null;
  const country = countryByCode(job.country_code);
  if (!country) return null;
  // The employer's own website, when we know its main domain ("unicef.org"; never a careers or recruitment host such as "inspira.un.org").
  const site = knownOrg(job.org_name, job.org_short)?.domains?.find((d) => /^[a-z0-9-]+\.[a-z]{2,}$/.test(d));
  const ld: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: job.title,
    description: job.description_html,
    datePosted: (job.published_at ?? job.first_seen_at).toISOString(),
    hiringOrganization: { "@type": "Organization", name: job.org_name, ...(site ? { sameAs: `https://${site}` } : {}) },
    url: opts.url,
    // Applications are made on the employer's site, never here.
    directApply: false,
  };
  // Only a published closing date; a vacancy without one has no validThrough (Google: omit it when unknown).
  if (job.deadline && /^\d{4}-\d{2}-\d{2}$/.test(job.deadline)) ld.validThrough = `${job.deadline}T23:59:59Z`;
  if (job.job_type && EMPLOYMENT_TYPE[job.job_type]) ld.employmentType = EMPLOYMENT_TYPE[job.job_type];
  if (job.reference) ld.identifier = { "@type": "PropertyValue", name: job.org_name, value: job.reference };
  if (job.is_remote) {
    // Fully remote: no place of work, and the country applicants may work from.
    ld.jobLocationType = "TELECOMMUTE";
    ld.applicantLocationRequirements = { "@type": "Country", name: country.name };
  } else {
    ld.jobLocation = {
      "@type": "Place",
      address: { "@type": "PostalAddress", ...(job.city ? { addressLocality: job.city } : {}), addressCountry: country.code },
    };
  }
  return ld;
}
