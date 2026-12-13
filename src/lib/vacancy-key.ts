/**
 * The same vacancy posted more than once (identical title, organization, place and closing date):
 * the cards fold such copies into one (src/components/job-card.tsx), the listing shows only the
 * newest (isListed in src/lib/jobs.ts), and an alert never sends a copy of a vacancy it sent before
 * (runAlerts in src/lib/digest.ts). No imports on purpose: browser components use it too, and must
 * not pull the database code in with it.
 */
export type VacancyKeyFields = { title: string; org_name: string | null; country_code: string | null; city: string | null; location_text: string | null; deadline: string | null };

export function sameVacancyKey(j: VacancyKeyFields): string {
  return [j.title.trim().toLowerCase(), j.org_name ?? "", j.country_code ?? "", (j.city ?? j.location_text ?? "").toLowerCase(), j.deadline ?? ""].join("|");
}
