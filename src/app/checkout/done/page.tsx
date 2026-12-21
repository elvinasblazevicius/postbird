import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { CheckoutDone, ResumeCheckoutButton } from "@/components/checkout-form";
import { CHECKOUT_COOKIE, findCheckout } from "@/lib/billing/checkout-links";
import { userStripeBudget } from "@/lib/billing/stripe";
import { CARD_STATEMENT_LINE } from "@/lib/early-access-copy";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Checkout complete", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Where Stripe sends the browser after a completed checkout (success_url). The checkout comes from
 * this browser's checkout cookie (src/lib/billing/checkout-links.ts), never from the address: what
 * started, whether the address still has to be confirmed, and the account link once it is ready.
 * Only a checkout Stripe reports completed counts (opening this page by hand after leaving Stripe's
 * page shows that nothing was finished, and reports no conversion).
 */
export default async function CheckoutDonePage() {
  const ref = (await cookies()).get(CHECKOUT_COOKIE)?.value ?? "";
  const c = await findCheckout(ref, userStripeBudget()).catch(() => null);
  if (c && c.completed === null) {
    // Stripe couldn't be asked just now and its webhook hasn't arrived: neither thanks nor "not finished".
    return (
      <div className="wrap-text py-16">
        <h1 className="text-ink">Confirming your checkout</h1>
        <p className="mt-3 text-lg text-slate">We&apos;re confirming your checkout with Stripe. Refresh this page in a moment, or check your inbox: if it went through, we email you the next step.</p>
      </div>
    );
  }
  if (c && c.completed === false) {
    return (
      <div className="wrap-text py-16">
        <h1 className="text-ink">Checkout not finished</h1>
        <p className="mt-3 text-lg text-slate">Your checkout on Stripe&apos;s page wasn&apos;t completed, so nothing has started and nothing was charged.</p>
        <div className="mt-8"><ResumeCheckoutButton checkoutRef={ref} /></div>
      </div>
    );
  }
  return (
    <div className="wrap-text py-16">
      <h1 className="text-ink">Thank you</h1>
      <div className="mt-6">
        {c ? (
          <CheckoutDone checkoutRef={ref} plan={c.plan} trial={c.trial} confirmFirst={c.confirmFirst} />
        ) : (
          <div role="status" className="rounded-xl bg-remote-bg p-5 text-[1.02rem] leading-relaxed text-ink">
            <p className="font-semibold">If you finished checkout, we&apos;ve emailed you the next step.</p>
            <p className="mt-2"> If it doesn&apos;t arrive in a few minutes, check your spam folder or <Link href="/account/login" className="font-semibold text-accent underline">get a sign-in link</Link>.</p>
          </div>
        )}
      </div>
      <p className="mt-6 text-[0.95rem] text-slate">
        Payments are handled by Stripe. Your receipts and payment emails come from Link, Stripe&apos;s merchant of record service. {CARD_STATEMENT_LINE}
      </p>
    </div>
  );
}
