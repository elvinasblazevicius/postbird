/**
 * Is real billing (Stripe Managed Payments) switched on? Safe to import in client components: only
 * the two price ids are public (they are in every checkout anyway). Until both are set, the site
 * keeps the early-access sign-up and charges nothing. The secret key and the webhook secret are
 * server-only (src/lib/billing/stripe.ts).
 */
export const STRIPE_PRICE_MONTHLY = process.env.NEXT_PUBLIC_STRIPE_PRICE_MONTHLY ?? "";
export const STRIPE_PRICE_QUARTERLY = process.env.NEXT_PUBLIC_STRIPE_PRICE_QUARTERLY ?? "";
/** "test" or "live": which Stripe mode the keys and prices belong to (shown on Admin → Overview). */
export const STRIPE_MODE: "test" | "live" = process.env.NEXT_PUBLIC_STRIPE_MODE === "live" ? "live" : "test";

export const BILLING_LIVE = Boolean(STRIPE_PRICE_MONTHLY && STRIPE_PRICE_QUARTERLY);
