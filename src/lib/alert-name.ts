/** A member's own name for an alert (saved_searches.name). No database code: the account page's form uses it too. */

/** The longest name a member can give an alert (also a check in the database, migration 068). */
export const ALERT_NAME_MAX = 80;

/**
 * A name typed for an alert, tidied: control characters out, spaces collapsed and trimmed. null: no
 * name (empty), back to the description. false: longer than ALERT_NAME_MAX.
 */
export function cleanAlertName(raw: unknown): string | null | false {
  // Control characters become spaces; invisible direction and zero-width marks go (they could make a name read backwards).
  const v = String(raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim();
  if (!v) return null;
  return [...v].length > ALERT_NAME_MAX ? false : v;
}
