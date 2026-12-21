"use client";

import { useEffect } from "react";
import { forgetAccountAction } from "@/app/account-session-actions";
import { SIGNED_IN_MARK } from "@/lib/account-session";
import { PREMIUM_MARK } from "@/lib/premium-mark";

/** On the "link isn't valid" page: this browser stops showing "Your account" (the stored link is out of date). */
export function ForgetAccount() {
  useEffect(() => {
    if (!document.cookie.includes(`${SIGNED_IN_MARK}=1`)) return;
    document.documentElement.removeAttribute("data-signed-in");
    forgetAccountAction().catch(() => {});
  }, []);
  return null;
}

/**
 * On "Your account is deleted" (/account/deleted): the action already removed the sign-in cookies, but the page
 * opens without a reload, so this also drops what the page still shows from before (the "Your account" link,
 * hidden Premium offers) and the Premium mark in local storage (src/components/premium-member.tsx).
 */
export function ForgetDeletedAccount() {
  useEffect(() => {
    document.documentElement.removeAttribute("data-signed-in");
    document.documentElement.removeAttribute("data-premium");
    try { localStorage.removeItem(PREMIUM_MARK); } catch { /* storage blocked: nothing kept */ }
  }, []);
  return null;
}
