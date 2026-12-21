import type { Metadata } from "next";
import Link from "next/link";
import { ForgetDeletedAccount } from "@/components/forget-account";

/**
 * Built at deploy without the database, so the header and footer list only the employer types that
 * always have vacancies; rendered again at most hourly after that, with the real counts (employerNav
 * in src/components/site-header.tsx). Nothing on it is about the person: "Delete my account"
 * (src/app/delete-account-actions.ts) opens it after the account is gone.
 */
export const revalidate = 3600;

// Under /account: never indexed (next.config.ts and robots.ts say so too) and never tracked (isPrivatePath).
export const metadata: Metadata = { title: "Your account is deleted", robots: { index: false, follow: false } };

export default function AccountDeletedPage() {
  return (
    <div className="wrap-text py-10 sm:py-20">
      <ForgetDeletedAccount />
      <h1 className="text-ink">Your account is deleted</h1>
      <p className="mt-3 text-lg text-slate">
        We&apos;ve deleted your address, your alerts, your saved jobs, your CV and your settings, and signed you out. We won&apos;t email you again.
      </p>
      <p className="mt-3 text-[0.95rem] text-slate">
        If you had a plan, your receipts and payment records stay with Stripe and Link, who sold it. You&apos;re welcome back any time: sign up again from any search.
      </p>
      <p className="mt-6">
        <Link href="/jobs" className="btn btn-primary">Browse the jobs</Link>
      </p>
    </div>
  );
}
