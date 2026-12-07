"use client";

import { useEffect } from "react";
import { forgetAccountAction } from "@/app/account-session-actions";
import { SIGNED_IN_MARK } from "@/lib/account-session";

/** On the "link isn't valid" page: this browser stops showing "Your account" (the stored link is out of date). */
export function ForgetAccount() {
  useEffect(() => {
    if (!document.cookie.includes(`${SIGNED_IN_MARK}=1`)) return;
    document.documentElement.removeAttribute("data-signed-in");
    forgetAccountAction().catch(() => {});
  }, []);
  return null;
}
