/**
 * The one optional question on "Cancel plan" (account page): why. A fixed list, so nothing personal
 * is typed, and the answer is stored without the address (cancelPlanAction in src/app/cancel-actions.ts).
 */
export const CANCEL_REASONS = [
  ["few", "Too few vacancies matched my search"],
  ["irrelevant", "The matches weren't relevant to me"],
  ["found", "I found a job"],
  ["price", "It costs too much"],
  ["trying", "I only wanted to try it"],
  ["other", "Another reason"],
] as const;

/** The stored wording of a chosen reason; null for no choice or anything not on the list. */
export function cancelReasonLabel(value: unknown): string | null {
  return CANCEL_REASONS.find(([key]) => key === value)?.[1] ?? null;
}
