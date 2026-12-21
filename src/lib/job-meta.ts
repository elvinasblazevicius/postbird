/**
 * A vacancy page's meta description (what search engines show under the title): the title, the employer, the
 * place and the closing date first, then the start of the listing's summary with employer boilerplate taken out.
 * Summaries copied from postings often open with a form ("General Information Type of contract: …", "Position Title:
 * Driver Location: …"), a link note ("By clicking the link above…") or a standard statement ("UNIDO is fully
 * committed to…"), which said nothing about the job. Pure, so it is unit-tested.
 */

/** Search engines show about this many characters. */
export const META_DESCRIPTION_MAX = 160;

/** A sentence that is boilerplate, not about the job. */
const BOILERPLATE: RegExp[] = [
  /^closes \d/i, // "Closes 21 Dec 2026." (already said in the lead)
  /^(?:by )?click(?:ing)?\b/i,
  /\bclick (?:here|on|the)\b/i,
  /^(?:please note|if you experience|note:)/i,
  /\bgeneral information\b/i,
  /\b(?:type of contract|contract type|position title|job title|post title|duty station|organizational unit|deadline for applications?|closing date|hardship level|vacancy (?:no|number|notice)|job (?:id|opening id|reference)|reference (?:no|number)|grade level|level)\s*:/i,
  /\bdeadline for applications\b/i,
  /\bat no stage of the recruitment process\b/i,
  /\b(?:does|do) not charge (?:a |any )?fee/i,
  /\b(?:is|are) (?:fully )?committed to (?:achieving|diversity|gender|a diverse|workforce)/i,
  /\bequal opportunit(?:y|ies) employer\b/i,
  /\bgender parity\b/i,
  /\bproficiency of language\(s\) required\b/i,
  /^\d+\s*\|/, // "24653 | Registry Deadline…"
  /https?:\/\//i,
];

/** Two or more "Label:" pairs in one sentence read as a form, not prose. */
const FORM_LABELS = /\b[A-Z][A-Za-z/()]*(?:\s+[A-Za-z/()]+){0,3}\s*:\s/g;

function isBoilerplate(sentence: string): boolean {
  if (BOILERPLATE.some((re) => re.test(sentence))) return true;
  return (sentence.match(FORM_LABELS)?.length ?? 0) >= 2;
}

/** The summary without boilerplate sentences, or "" when none is left. Numbering ("1. ") at the start goes too. */
export function cleanSummary(summary: string | null | undefined): string {
  if (!summary) return "";
  const text = summary.replace(/\s+/g, " ").trim().replace(/^\d{1,2}[.)]\s+/, "");
  // Sentences end at ". ", "! " or "? " followed by a capital, a digit or a quote (so "e.g. the" stays whole).
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/);
  return sentences.filter((s) => s.length > 0 && !isBoilerplate(s)).join(" ").trim();
}

/** `text` cut to at most `max` characters at a word boundary, with "…" when cut. */
export function clip(text: string, max: number = META_DESCRIPTION_MAX): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:–—-]+$/, "")}…`;
}

/**
 * "Driver at UNHCR in Nairobi, Kenya. Closes 19 Jan 2027. The driver will operate under…": what, who, where and
 * until when, then the cleaned summary, at most META_DESCRIPTION_MAX characters. `where` and `closes` are already
 * in words (null when unknown).
 */
export function jobMetaDescription(job: { title: string; org: string | null; where: string | null; closes: string | null; summary: string | null }): string {
  const lead = `${job.title}${job.org ? ` at ${job.org}` : ""}${job.where ? ` in ${job.where}` : ""}.`.replace(/\.\.$/, ".");
  const parts = [lead, job.closes ? `Closes ${job.closes}.` : null];
  const summary = cleanSummary(job.summary);
  const head = parts.filter(Boolean).join(" ");
  if (summary) return clip(`${head} ${summary}`);
  return clip(`${head} Apply on the employer's website.`);
}
