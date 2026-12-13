/**
 * Bounces and spam complaints, reported by Resend's webhook (src/app/api/resend/webhook/route.ts).
 * An address that bounces for good, or whose owner marked our email as spam, gets no more email:
 * sending on would hurt delivery for everyone else (Gmail's limit for complaints is 0.3%). A paying
 * subscriber it happens to is also listed on Admin → Overview, since they are charged for alerts
 * that no longer reach them. Server only.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@/lib/db";
import { recordOpsEvent } from "@/lib/ops-events";
import { LIVE_STATUSES } from "@/lib/billing/statuses";

export type EmailProblem = "bounced" | "complained";

/** How old a webhook message may be (Svix's own tolerance): older ones are replays. */
const TOLERANCE_SECONDS = 5 * 60;

/**
 * Checks a Resend (Svix) webhook signature: HMAC-SHA256 of "id.timestamp.body" with the secret
 * ("whsec_" + base64 key), compared in constant time with each "v1,<base64>" in the header.
 * Pure, so it is unit-tested.
 */
export function verifyResendSignature(opts: { secret: string; id: string | null; timestamp: string | null; signature: string | null; body: string; now?: number }): boolean {
  const { secret, id, timestamp, signature, body } = opts;
  if (!secret || !id || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > TOLERANCE_SECONDS) return false;
  let key: Buffer;
  try {
    key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  } catch {
    return false;
  }
  if (!key.length) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** What a webhook message means for us: a permanent bounce or a complaint, and for which addresses; null for anything else. */
export function emailProblemFrom(event: unknown): { problem: EmailProblem; to: string[] } | null {
  const e = event as { type?: unknown; data?: { to?: unknown; bounce?: { type?: unknown } } } | null;
  if (!e || typeof e.type !== "string") return null;
  const to = (Array.isArray(e.data?.to) ? e.data.to : typeof e.data?.to === "string" ? [e.data.to] : [])
    .filter((x): x is string => typeof x === "string" && x.includes("@"))
    .map((x) => x.trim().toLowerCase())
    .slice(0, 20);
  if (!to.length) return null;
  if (e.type === "email.complained") return { problem: "complained", to };
  // Only a permanent bounce (the mailbox doesn't exist): a full mailbox or a slow server is tried again by Resend.
  if (e.type === "email.bounced" && String(e.data?.bounce?.type ?? "").toLowerCase() === "permanent") return { problem: "bounced", to };
  return null;
}

/**
 * Stops emails to the addresses (free and paid alike) and records why. Returns how many
 * subscribers it changed. A complaint outranks an earlier bounce note; nothing is deleted.
 */
export async function recordEmailProblem(problem: EmailProblem, addresses: string[]): Promise<number> {
  if (!addresses.length) return 0;
  const rows = await sql<{ id: number; billing_status: string }[]>`
    update subscribers
    set status = 'unsubscribed', unsubscribed_at = coalesce(unsubscribed_at, now()), confirm_token = null, pending_changes = null,
        email_problem = ${problem}, email_problem_at = now()
    where lower(email) = any(${addresses}) and (email_problem is distinct from ${problem} or status <> 'unsubscribed')
    returning id::int as id, billing_status`;
  const paying = rows.filter((r) => (LIVE_STATUSES as readonly string[]).includes(r.billing_status)).length;
  if (paying) {
    await recordOpsEvent("emails", problem === "bounced"
      ? "A paying subscriber's address bounces, so their alerts have stopped while the plan runs. See Admin → Subscribers (Email problem)."
      : "A paying subscriber marked our email as spam, so their alerts have stopped while the plan runs. See Admin → Subscribers (Email problem).");
  }
  return rows.length;
}
