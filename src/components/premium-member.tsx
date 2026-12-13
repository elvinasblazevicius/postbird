"use client";

import { useEffect } from "react";
import { PREMIUM_MARK } from "@/lib/premium-mark";

/**
 * Remembers, in this browser only, that its owner has Premium: opening the account page with a
 * live plan stores the mark (pb_premium in local storage, with an end date 35 days on, renewed on
 * each visit); opening it without one removes it. Pages then hide the Premium promotions (marked
 * data-premium-promo) for them: an inline script in the root layout sets <html data-premium>
 * before the page paints, so a member never sees the card flash. Nothing is sent anywhere.
 */
export function RememberPremium({ premium }: { premium: boolean }) {
  useEffect(() => {
    try {
      if (premium) localStorage.setItem(PREMIUM_MARK, String(Date.now() + 35 * 86_400_000));
      else localStorage.removeItem(PREMIUM_MARK);
      document.documentElement.toggleAttribute("data-premium", premium);
    } catch { /* storage blocked: promotions stay */ }
  }, [premium]);
  return null;
}
