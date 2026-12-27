import type { Metadata } from "next";
import Link from "next/link";
import { StripUrlToken } from "@/components/strip-url-token";
import { ConfirmForm } from "@/components/token-forms";
import { describeSearch, wouldReplace } from "@/lib/saved-searches";
import { findByConfirmToken } from "@/lib/subscribers";

export const dynamic = "force-dynamic";
// The token is in the address: no referrer at all goes to any other site, and the token is taken
// out of the address bar once the page has loaded (the forms carry it).
export const metadata: Metadata = { title: "Confirm your email", robots: { index: false, follow: false }, referrer: "no-referrer" };

const TOKEN_PARAMS = ["token"];

type Props = { searchParams: Promise<{ token?: string | string[] }> };

export default async function ConfirmPage({ searchParams }: Props) {
  const raw = (await searchParams).token;
  // A repeated parameter arrives as an array; findByConfirmToken accepts only a well-formed token.
  const token = typeof raw === "string" ? raw : "";
  const sub = token ? await findByConfirmToken(token) : null;
  // On the free plan, another search takes the place of the one followed now: that is asked, not done on opening the link
  // (anyone can type someone's address into the sign-up form).
  const from = sub && sub.weekly_search !== null ? await wouldReplace(sub.id, sub.weekly_search).catch(() => null) : null;
  const change = from && sub ? { from, to: (await describeSearch(sub.weekly_search ?? "")) ?? "your new search", off: sub.status !== "confirmed" || !sub.weekly_email } : undefined;
  return (
    <div className="wrap-text py-20">
      <StripUrlToken params={TOKEN_PARAMS} />
      {/* With a valid link the form shows the heading itself: it changes once the address is confirmed. */}
      {sub ? null : <h1 className="text-ink">Confirm your email</h1>}
      {sub ? (
        <ConfirmForm token={token} email={sub.email} change={change} />
      ) : !token ? (
        <p className="mt-3 text-lg text-slate">
          Open the link in the confirmation email we sent you to finish signing up. Didn&apos;t get it? Check your spam folder or{" "}
          <Link href="/alerts#alert-signup" className="text-accent underline">sign up again</Link>.
        </p>
      ) : (
        <p className="mt-3 text-lg text-slate">
          This confirmation link has already been used or is no longer valid. If you&apos;re not receiving our emails,{" "}
          <Link href="/alerts#alert-signup" className="text-accent underline">sign up again</Link>.
        </p>
      )}
    </div>
  );
}
