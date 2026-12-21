import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { ResumeCheckoutButton } from "@/components/checkout-form";
import { CHECKOUT_COOKIE, findCheckout } from "@/lib/billing/checkout-links";
import { userStripeBudget } from "@/lib/billing/stripe";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Checkout closed", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Where Stripe sends the browser when the visitor leaves its checkout page (cancel_url): nothing
 * was charged, and "Return to checkout" opens a fresh page for the same checkout while it can.
 */
export default async function CheckoutClosedPage() {
  const ref = (await cookies()).get(CHECKOUT_COOKIE)?.value ?? "";
  const c = await findCheckout(ref, userStripeBudget()).catch(() => null);
  return (
    <div className="wrap-text py-16">
      <h1 className="text-ink">Checkout closed</h1>
      {c?.started || c?.completed ? null : <p className="mt-3 text-lg text-slate">Nothing was charged.</p>}
      <div className="mt-8">
        {c && !c.started && !c.completed ? (
          <ResumeCheckoutButton checkoutRef={ref} />
        ) : c ? (
          <p className="text-ink">Your checkout went through and your plan has started. Check your inbox for the next step.</p>
        ) : (
          <p className="text-ink">
            <Link href="/pricing/trial" className="font-semibold text-accent underline">Start again from the free trial page</Link>.
          </p>
        )}
      </div>
      <p className="mt-8">
        <Link href="/pricing" className="text-accent underline">See plans and questions</Link> · <Link href="/jobs" className="text-accent underline">Keep browsing jobs</Link>
      </p>
    </div>
  );
}
