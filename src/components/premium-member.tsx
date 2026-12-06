"use client";

import { useEffect } from "react";

/**
 * Remembers, in this browser only, that its owner has Premium: opening the account page with a
 * live plan stores the mark (pb_premium in local storage, with an end date 35 days on, renewed on
 * each visit); opening it without one removes it. Pages then hide the Premium promotions (marked
 * data-premium-promo) for them: an inline script in the root layout sets <html data-premium>
 * before the page paints, so a member never sees the card flash. Nothing is sent anywhere.
 */
export const PREMIUM_MARK = "pb_premium";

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

/** The inline script for <head>: marks <html> while the stored mark is in date. */
export const PREMIUM_MARK_SCRIPT = `try{var v=+localStorage.getItem("${PREMIUM_MARK}");if(v>Date.now())document.documentElement.setAttribute("data-premium","")}catch(e){}`;
