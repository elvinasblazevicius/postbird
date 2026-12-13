import Link from "next/link";
import { FreeWeeklyForm } from "@/components/token-forms";
import { TrackedLink } from "@/components/tracking";
import { siteConfig } from "@/lib/site";

/**
 * "Get vacancies like this by email" beside a vacancy's Apply panel and on a closed vacancy's page:
 * the free weekly email's own sign-up form (one email field, its consent wording and server action),
 * following a search made from the vacancy (alertSearchFor in src/lib/job-page.ts). `source` is the
 * placement recorded with the sign-up (alert_signup). Without the free weekly email it is a link to
 * the paid alerts' trial page instead (premium_cta_click with the same source). One per page: the
 * form's email field has a fixed id.
 */
export function JobAlertSignup({ search, label, source, className = "" }: { search: string; label: string | null; source: string; className?: string }) {
  const query = search ? `?search=${encodeURIComponent(search)}` : "";
  if (!siteConfig.freeWeeklyEmail) {
    return (
      <p className={`text-sm ${className}`}>
        <TrackedLink href={`/pricing/trial${query}`} event="premium_cta_click" source={source} className="font-medium text-accent underline-offset-2 hover:underline">
          Get vacancies like this by email
        </TrackedLink>
      </p>
    );
  }
  return (
    <section aria-labelledby="like-this-heading" className={`rounded-xl border border-sky-rule bg-sky-wash p-4 ${className}`}>
      <h2 id="like-this-heading" className="text-base font-semibold leading-snug text-ink">Get vacancies like this by email</h2>
      <p className="mt-1 mb-3 text-sm leading-snug text-ink">
        A free email every Monday. Follows: <strong className="font-semibold">{label ?? "all new vacancies"}</strong>.{" "}
        <Link href={`/alerts${query}#alert-signup`} prefetch={false} className="whitespace-nowrap text-accent underline underline-offset-2">Change</Link>
      </p>
      <FreeWeeklyForm compact source={source} search={search || undefined} />
    </section>
  );
}
