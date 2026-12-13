/**
 * The "Your CV check is ready" email, sent by the matching job when a free check finishes
 * (scripts/match.ts → runMatching's onFreeCheckDone). Once per subscriber (the idempotency key).
 */
import { sql } from "@/lib/db";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { freeCvCheckEmail } from "@/lib/email-templates";
import { cvMatchedJobs } from "@/lib/jobs";
import { absoluteUrl } from "@/lib/site";
import { FREE_CHECK, hasNamedSearch } from "./free-check";

export async function sendFreeCheckEmail(subscriberId: number): Promise<boolean> {
  if (!isEmailConfigured()) return false;
  const [s] = await sql<{ email: string; unsubscribe_token: string; checked: number | null }[]>`
    select email, unsubscribe_token, free_cv_check_count as checked from subscribers
    where id = ${subscriberId} and status = 'confirmed' and billing_status = 'none' and free_cv_check_done_at is not null`;
  if (!s) return false;
  const jobs = await cvMatchedJobs(subscriberId, { limit: FREE_CHECK.reviews, minScore: 0 });
  const res = await sendEmail({
    to: s.email,
    ...freeCvCheckEmail({
      jobs,
      checked: s.checked ?? 0,
      hasSearch: await hasNamedSearch(subscriberId),
      matchesUrl: absoluteUrl("/account/matches"),
      pricingUrl: absoluteUrl("/pricing?utm_source=cv-check&utm_medium=email"),
      accountUrl: absoluteUrl(`/alerts/manage?token=${s.unsubscribe_token}`),
      unsubscribeUrl: absoluteUrl(`/alerts/unsubscribe?token=${s.unsubscribe_token}`),
    }),
    idempotencyKey: `cv-check:${subscriberId}`,
  });
  return res.ok;
}
