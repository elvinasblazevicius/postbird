"use server";

import { cookies } from "next/headers";
import { forgetAccount } from "@/lib/account-session";

/** The remembered account link no longer works (a newer one was emailed): forget it in this browser. */
export async function forgetAccountAction() {
  forgetAccount(await cookies());
}
