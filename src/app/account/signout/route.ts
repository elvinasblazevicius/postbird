import { NextResponse, type NextRequest } from "next/server";
import { forgetAccount } from "@/lib/account-session";

/** "Sign out of this browser" (a form POST from the account page): forgets the account here and goes home. */
export function POST(request: NextRequest) {
  const res = NextResponse.redirect(new URL("/", request.url), 303);
  forgetAccount(res.cookies);
  return res;
}
