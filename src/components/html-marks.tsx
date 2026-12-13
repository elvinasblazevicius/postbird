"use client";

import { useLayoutEffect } from "react";
import { PREMIUM_MARK } from "@/lib/premium-mark";
import { SIGNED_IN_MARK } from "@/lib/account-session";

/**
 * React clears every attribute of <html> that it didn't render when the page hydrates, so the marks
 * the inline <head> script sets before the first paint (data-premium, data-signed-in) are set again
 * here, before the browser paints the hydrated page: members never see a promotion flash, and
 * signed-in visitors never see "Sign in" flash.
 */
export function HtmlMarks() {
  useLayoutEffect(() => {
    const html = document.documentElement;
    const signedIn = new RegExp(`(?:^|; )${SIGNED_IN_MARK}=1(?:;|$)`).test(document.cookie);
    try {
      // Premium only while signed in (see PREMIUM_MARK_SCRIPT).
      html.toggleAttribute("data-premium", signedIn && +(localStorage.getItem(PREMIUM_MARK) ?? 0) > Date.now());
    } catch { /* storage blocked: promotions stay */ }
    html.toggleAttribute("data-signed-in", signedIn);
  }, []);
  return null;
}
