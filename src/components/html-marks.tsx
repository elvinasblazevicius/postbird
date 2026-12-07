"use client";

import { useLayoutEffect } from "react";
import { PREMIUM_MARK } from "@/components/premium-member";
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
    try {
      html.toggleAttribute("data-premium", +(localStorage.getItem(PREMIUM_MARK) ?? 0) > Date.now());
    } catch { /* storage blocked: promotions stay */ }
    html.toggleAttribute("data-signed-in", new RegExp(`(?:^|; )${SIGNED_IN_MARK}=1(?:;|$)`).test(document.cookie));
  }, []);
  return null;
}
