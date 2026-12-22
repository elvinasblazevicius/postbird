import { MAX_SAVED_SEARCHES } from "@/lib/saved-search-limit";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ContinueCheckoutForm } from "@/components/checkout-form";
import { findCheckoutLink } from "@/lib/billing/checkout-links";
import { BILLING_LIVE } from "@/lib/billing/live";
import { ONE_TRIAL_RULE } from "@/lib/early-access-copy";
import { siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

// Private page (under /account: never indexed, cached or tracked). The token is in the address,
// so no referrer goes to any other site.
export const metadata: Metadata = { title: "Continue to daily alerts", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { searchParams: Promise<{ token?: string | string[] }> };

/**
 * The single-use checkout link emailed to a confirmed address, or one that has or had a plan
 * (see src/lib/billing/checkout-links.ts). Opening the page doesn't use the
 * link up (mail scanners open links); the button does.
 */
export default async function ContinuePage({ searchParams }: Props) {
  if (!BILLING_LIVE) notFound();
  const raw = (await searchParams).token;
  const token = typeof raw === "string" ? raw : "";
  const link = await findCheckoutLink(token);
  const p = siteConfig.premium;

  return (
    <div className="wrap-text py-16">
      <h1 className="text-ink">Continue to daily alerts</h1>
      {!link ? (
        <p className="mt-3 text-lg text-slate">
          This link has already been used or has expired. Each link works once, for a limited time.{" "}
          <Link href="/pricing/trial" className="font-semibold text-accent underline">Start again</Link> and we&apos;ll email you a new one.
        </p>
      ) : link.state === "live" ? (
        <p className="mt-3 text-lg text-slate">
          <strong className="text-ink">{link.email}</strong> already has daily alerts, so there&apos;s nothing to buy.{" "}
          <Link href="/account/login" className="font-semibold text-accent underline">Get a sign-in link</Link> to open your account.
        </p>
      ) : (
        <>
          <p className="mt-3 text-lg text-slate">
            For <strong className="text-ink">{link.email}</strong>: new vacancies matching your searches, by email, daily or weekly, with up to {MAX_SAVED_SEARCHES} searches.
            {link.state === "returning" ? ` ${ONE_TRIAL_RULE}` : ` ${p.trialDays} days free, then ${p.priceSummary}.`}
          </p>
          <div className="mt-8">
            <ContinueCheckoutForm token={token} trial={link.state === "new"} defaultPlan={link.plan} />
          </div>
        </>
      )}
    </div>
  );
}
