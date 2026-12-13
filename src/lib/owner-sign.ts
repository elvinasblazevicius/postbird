/**
 * The owner marker's value, signed (server only): "1." and an HMAC of the server secret. The browser only
 * checks that the cookie is there (src/lib/owner.ts) to send nothing; the server checks the signature, so a
 * visitor who sets pb_owner by hand can't mark a connection as the owner's (and so wipe its visit counts).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { OWNER_COOKIE } from "@/lib/owner";
import { sharedSecret } from "@/lib/server-secret";

/** The value to store; plain "1" when no server secret is set (then nothing can be verified). */
export function signedOwnerValue(): string {
  const secret = sharedSecret();
  return secret ? `1.${createHmac("sha256", secret).update("pb-owner").digest("hex").slice(0, 32)}` : "1";
}

const VALUE_RE = new RegExp(`(?:^|;\\s*)${OWNER_COOKIE}=([^;]*)`);

/** Whether a Cookie header carries the correctly signed marker. */
export function isVerifiedOwner(cookies: string | null | undefined): boolean {
  if (!cookies || !sharedSecret()) return false;
  const got = VALUE_RE.exec(cookies)?.[1] ?? "";
  const want = signedOwnerValue();
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
