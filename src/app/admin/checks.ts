/**
 * Admin → Overview's safety checks. A check that can't be run (the database didn't answer, a table is missing)
 * must never look like "nothing found": `attempt` records it, and the page then says "Couldn't check: …" instead
 * of the green all-clear. Pure apart from running the check it is given.
 */
export type CheckFailure = { what: string; error: string };

/** A short, single-line reason, safe to show: no addresses, no long payloads. */
export function failureReason(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : "unknown error";
  return (raw || "unknown error").replace(/[^\s@<>"'()]+@[^\s@<>"'()]+/g, "[address]").replace(/\s+/g, " ").trim().slice(0, 140);
}

/**
 * Runs one check. When it fails, the failure is added to `failures` (named in the owner's words by `what`)
 * and `fallback` is returned so the rest of the page can still be drawn.
 */
export async function attempt<T>(failures: CheckFailure[], what: string, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (e) {
    failures.push({ what, error: failureReason(e) });
    return fallback;
  }
}

export type AttentionState = "attention" | "unchecked" | "clear";

/**
 * What the box at the top of the overview says: "attention" when anything needs the owner; "unchecked" when nothing
 * was found but a check itself failed (so nothing can be promised); "clear" only when every check ran and found nothing.
 */
export function attentionState(found: { warnings: number; errors: number; flags: number }, failures: CheckFailure[]): AttentionState {
  if (found.warnings + found.errors + found.flags > 0) return "attention";
  return failures.length ? "unchecked" : "clear";
}
