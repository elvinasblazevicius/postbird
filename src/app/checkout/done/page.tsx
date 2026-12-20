import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { CheckoutDone } from "@/components/checkout-form";
import { CHECKOUT_COOKIE, findCheckout } from "@/lib/billing/checkout-links";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Checkout complete", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Where Stripe sends the browser after a completed checkout (success_url). The checkout comes from
 * this browser's checkout cookie (src/lib/billing/checkout-links.ts), never from the address: what
 * started, whether the address still has to be confirmed, and the account link once it is ready.
 */
export default async function CheckoutDonePage() {
  const ref = (await cookies()).get(CHECKOUT_COOKIE)?.value ?? "";
  const c = await findCheckout(ref).catch(() => null);
  return (
    <div className="wrap-text py-16">
      <h1 className="text-ink">Thank you</h1>
      <div className="mt-6">
        {c ? (
          <CheckoutDone checkoutRef={ref} plan={c.plan} trial={c.trial} confirmFirst={c.confirmFirst} />
        ) : (
          <div role="status" className="rounded-xl bg-remote-bg p-5 text-[1.02rem] leading-relaxed text-ink">
            <p className="font-semibold">Your checkout is complete.</p>
            <p className="mt-2">We&apos;ve emailed you the next step. If it doesn&apos;t arrive in a few minutes, check your spam folder or <Link href="/account/login" className="font-semibold text-accent underline">get a sign-in link</Link>.</p>
          </div>
        )}
      </div>
    </div>
  );
}
