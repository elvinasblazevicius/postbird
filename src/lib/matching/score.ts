/**
 * How a CV match is shown: its score (0 to 100, from the AI's review, ai.ts) as a label and five
 * steps, and its reasons.
 */

/** `level` (ai.ts): met, partly met, missing, or for the candidate to check. Without it (older matches): `ok` says met or not. */
export type Reason = { ok: boolean; text: string; level?: "met" | "partial" | "missing" | "check" };

/** Shown in the account and in emails: a score of at least STRONG is a strong match, of at least GOOD a good one. */
export const STRONG = 80;
export const GOOD = 65;
/** Below this the vacancy isn't stored as a match at all. */
export const KEEP = 55;
/** Matches stored per CV, best first. */
export const MAX_CV_MATCHES = 300;

export function matchLabel(score: number): "Strong match" | "Good match" | null {
  return score >= STRONG ? "Strong match" : score >= GOOD ? "Good match" : null;
}

/**
 * The label shown beside a CV match's five steps. Below KEEP a vacancy is never stored for a member, but a
 * free CV check shows its best few whatever their score: a weak one must read as weak.
 */
export function fitLabel(score: number): "Strong match" | "Good match" | "Possible match" | "Not a close fit" {
  return matchLabel(score) ?? (score >= KEEP ? "Possible match" : "Not a close fit");
}

/** The score as 1 to 5 filled steps, shown beside the label instead of a percentage (which would read as a chance of being hired). */
export function matchSteps(score: number): number {
  return score >= 90 ? 5 : score >= STRONG ? 4 : score >= GOOD ? 3 : score >= KEEP ? 2 : 1;
}
