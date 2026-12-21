/**
 * Wording that says a vacancy has no closing date because applications are taken until the post is
 * filled ("open until filled", "applications will be reviewed on a rolling basis", "ongoing recruitment").
 * Shown as "Open until filled" instead of "No closing date given" (only for listings without a closing date).
 */
const UNTIL_FILLED =
  /\b(?:open until (?:the (?:position|post|vacancy|role) is )?filled|until (?:the )?(?:position|post|vacancy|role) (?:is|has been) filled|(?:applications?|candidates?|cvs?) (?:will|are|is|shall) (?:be )?(?:reviewed|considered|accepted|screened|assessed|processed|evaluated)(?: [a-z]+){0,3} (?:on|in) an? (?:rolling|ongoing|continuous|continual|first[- ]come[,-]? first[- ]served) basis|(?:on|in) an? (?:rolling|ongoing|continuous) basis until (?:the )?(?:position|post|vacancy|role) is filled|rolling (?:recruitment|application process|applications? basis)|ongoing recruitment|no (?:fixed )?(?:closing date|application deadline)|(?:closing date|deadline)\s*:?\s*(?:open|ongoing|rolling|until filled|none))\b/i;

export function saysUntilFilled(text: string | null | undefined): boolean {
  return !!text && UNTIL_FILLED.test(text.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " "));
}

/** Undated listings first seen this many days ago or more get a quiet "may have closed" note. */
export const MAY_HAVE_CLOSED_DAYS = 30;

/** "Posted 45 days ago, may have closed" for an undated listing older than MAY_HAVE_CLOSED_DAYS; null otherwise. */
export function mayHaveClosedNote(job: { deadline: string | null; until_filled?: boolean | null; published_at: Date | string | null; first_seen_at: Date | string }, now: number = Date.now()): string | null {
  if (job.deadline || job.until_filled) return null;
  const posted = new Date(job.published_at ?? job.first_seen_at).getTime();
  if (Number.isNaN(posted)) return null;
  const days = Math.floor((now - posted) / 86_400_000);
  return days >= MAY_HAVE_CLOSED_DAYS ? `Posted ${days} days ago, may have closed` : null;
}
