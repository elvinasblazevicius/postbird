"use server";

import { cookies } from "next/headers";
import { forgetAccount } from "@/lib/account-session";

/** The remembered account link no longer works (replaced by "Sign out on all devices"): forget it in this browser. */
export async function forgetAccountAction() {
  forgetAccount(await cookies());
}
