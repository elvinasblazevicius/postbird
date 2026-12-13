import type { Metadata } from "next";
import Link from "next/link";
import { StripUrlToken } from "@/components/strip-url-token";
import { signInLinkEmail } from "@/lib/account";

export const dynamic = "force-dynamic";
// The link is in the address: no referrer goes anywhere, and it is taken out of the address bar once
// the page has loaded (the form carries it).
// "same-origin": the address (with the sign-in key) never reaches another site, and the Continue form still carries
// this site's Origin for the same-site check in browsers without Sec-Fetch-Site ("no-referrer" would make it "null").
export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false }, referrer: "same-origin" };

type Props = { searchParams: Promise<{ k?: string | string[] }> };

/**
 * The emailed sign-in link lands here: it shows which address it signs in and asks to continue (a POST
 * to /account/signin/go). Opening the link alone signs nothing in, so mail scanners don't, and nobody
 * is signed into an account that isn't theirs without seeing its address first.
 */
export default async function SignInPage({ searchParams }: Props) {
  const raw = (await searchParams).k;
  const k = typeof raw === "string" ? raw : "";
  const email = await signInLinkEmail(k).catch(() => null);
  return (
    <div className="mx-auto max-w-xl px-4 py-20 sm:px-6">
      <StripUrlToken params={["k"]} />
      <h1 className="text-[2rem] font-semibold text-ink">Sign in</h1>
      {email ? (
        <>
          <p className="mt-3 text-lg text-slate">Sign in to the account for <strong className="text-ink">{email}</strong> on this device?</p>
          <form action="/account/signin/go" method="post" className="mt-6">
            <input type="hidden" name="k" value={k} />
            <button type="submit" className="min-h-11 rounded-lg bg-brand px-6 py-3 text-base font-semibold text-white hover:bg-accent">Continue</button>
          </form>
          <p className="mt-4 text-sm text-slate">Not your address? Close this page: nothing changes.</p>
        </>
      ) : (
        <>
          <p className="mt-3 text-lg text-slate">This sign-in link has expired or isn&apos;t valid. Ask for a new one.</p>
          <p className="mt-6"><Link href="/account/login" className="rounded-lg bg-brand px-5 py-3 font-semibold text-white hover:bg-accent">Email me a sign-in link</Link></p>
        </>
      )}
    </div>
  );
}
