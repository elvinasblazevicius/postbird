import type { Metadata } from "next";
import Link from "next/link";
import { AccountLinkForm, SignedOutAllNote } from "@/components/account-forms";
import siteConfig from "@site-config";

/**
 * Built at deploy without the database, so the header and footer list only the employer types that
 * always have vacancies; rendered again at most hourly after that, with the real counts (employerNav
 * in src/components/site-header.tsx).
 */
export const revalidate = 3600;

export const metadata: Metadata = { title: "Sign in: manage or cancel your alerts", robots: { index: false, follow: false } };

/**
 * "Email me my account link": the account page has no password; its private link is emailed to the
 * address. Two ways in, one action: manage alerts, or cancel a plan (the same link, worded for it).
 */
export default function AccountLoginPage() {
  const privacy = (
    <p className="mt-3 text-sm text-slate">
      We use your address to send these emails and never sell it. <Link href="/privacy" className="underline underline-offset-2 hover:text-accent">Privacy policy</Link>
    </p>
  );
  return (
    <div className="mx-auto max-w-xl px-4 py-10 sm:px-6 sm:py-20">
      <h1 className="text-[2rem] font-semibold text-ink">Sign in</h1>
      <SignedOutAllNote />
      <p data-signed-in-only="" className="mt-4 rounded-xl bg-remote-bg p-4 text-ink">
        You&apos;re signed in on this browser. <Link href="/account" className="font-semibold text-accent underline underline-offset-2">Go to your account</Link>
      </p>
      <p className="mt-3 text-lg text-slate">
        There&apos;s no password: enter the address you get our emails at and we&apos;ll email you a sign-in link (it works for 24 hours) to your account, where you see your plan and billing and your CV matches, change your searches,
        switch between daily and weekly emails, or unsubscribe. Once you open the link, this browser stays signed in.
      </p>

      <section aria-label="Email me a sign-in link" className="mt-6 rounded-xl border border-rule p-5 sm:p-6">
        <AccountLinkForm />
        {privacy}
      </section>

      <details className="group mt-5 rounded-xl border border-rule">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 font-semibold text-ink hover:bg-mist [&::-webkit-details-marker]:hidden">
          Want to cancel your plan?
          <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-slate transition-transform group-open:rotate-180" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
        </summary>
        <div className="border-t border-rule px-5 pb-5 pt-4">
          <p className="mb-4 text-[0.95rem] text-slate">
            We&apos;ll email you the link to your account. Open it and choose &quot;Cancel plan&quot;: it opens the cancel page of Paddle, our reseller. You
            keep alerts until the end of the period you&apos;ve paid for and aren&apos;t charged again.
          </p>
          <AccountLinkForm intent="cancel" />
          <p className="mt-4 text-sm leading-relaxed text-slate">
            You can also cancel from the link in Paddle&apos;s receipt email, or email us at{" "}
            <a href={`mailto:${siteConfig.contactEmail}`} className="text-accent underline">{siteConfig.contactEmail}</a> and we&apos;ll cancel it for you.
          </p>
        </div>
      </details>

      <p className="mt-6 text-[0.95rem] text-ink">
        Trouble signing in? See <Link href="/help" className="font-semibold text-accent underline underline-offset-2">Help</Link>.
      </p>
      <p className="mt-2 text-[0.95rem] text-ink">
        Not signed up yet? <Link href="/jobs?alert=1#search-alert" className="font-semibold text-accent underline underline-offset-2">Get the free weekly email or daily alerts</Link>
      </p>
    </div>
  );
}
