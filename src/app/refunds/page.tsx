import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { RefundPolicyText } from "@/components/refund-policy";
import { BILLING_LIVE } from "@/lib/billing/live";
import { siteConfig } from "@/lib/site";

/**
 * Built at deploy without the database, so the header and footer list only the employer types that
 * always have vacancies; rendered again at most hourly after that, with the real counts (employerNav
 * in src/components/site-header.tsx).
 */
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Refunds",
  description: `${siteConfig.name} refund policy for email alerts: a full refund of any charge if you ask within 14 days.`,
  alternates: { canonical: "/refunds" },
};

export default function RefundsPage() {
  return (
    <>
      <PageHeader title="Refunds" crumbs={[{ href: "/", label: "Home" }, { href: "/refunds", label: "Refunds" }]} />
      <div className="wrap-text space-y-5 py-12 text-[1.02rem] leading-relaxed text-ink">
        <p className="text-sm text-slate">Last updated 21 December 2026</p>
        {BILLING_LIVE ? null : (
          <p className="rounded-xl bg-mist px-4 py-3">
            Paid email alerts aren&apos;t open yet and nothing is charged. This policy will apply once they are.
          </p>
        )}
        <RefundPolicyText />
        <p>
          To stop future charges, cancel from your account page (see <Link href="/terms#cancel" className="text-accent underline">Canceling</Link>). Canceling
          doesn&apos;t refund a charge by itself; to get one back, email us as above.
        </p>
        <p className="text-sm text-slate">
          {siteConfig.name} is run by {siteConfig.operator.name}. Payments are handled by Stripe: your purchase is &ldquo;Sold through Link&rdquo;, Stripe&apos;s merchant of record service. Full terms:{" "}
          <Link href="/terms" className="text-accent underline">Terms of use</Link>.
        </p>
      </div>
    </>
  );
}
