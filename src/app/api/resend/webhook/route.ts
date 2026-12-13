import { emailProblemFrom, recordEmailProblem, verifyResendSignature } from "@/lib/email-problems";
import { recordOpsEvent } from "@/lib/ops-events";
import { readCapped } from "@/lib/read-capped";

export const dynamic = "force-dynamic";

/**
 * Resend's webhook (Resend → Webhooks → this address, events "email.bounced" and "email.complained";
 * its signing secret is RESEND_WEBHOOK_SECRET). A permanent bounce or a spam complaint stops emails to
 * that address (src/lib/email-problems.ts). Every message is checked against the signature first, so
 * nobody else can unsubscribe an address through it. Other events are acknowledged and ignored.
 */
export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET ?? "";
  if (!secret) return new Response("Webhook secret not set.", { status: 503 });
  // Never more than this is read, whatever is sent.
  const body = await readCapped(req, 100_000);
  if (body === null) return new Response("Too large.", { status: 413 });
  const ok = verifyResendSignature({
    secret,
    id: req.headers.get("svix-id"),
    timestamp: req.headers.get("svix-timestamp"),
    signature: req.headers.get("svix-signature"),
    body,
  });
  if (!ok) return new Response("Bad signature.", { status: 401 });
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return new Response("Bad request.", { status: 400 });
  }
  const found = emailProblemFrom(event);
  if (!found) return new Response(null, { status: 204 });
  try {
    await recordEmailProblem(found.problem, found.to);
  } catch (e) {
    // A 500 makes Resend try again later; the message has no address in it.
    await recordOpsEvent("emails", `Email webhook failed: ${(e as Error)?.message ?? String(e)}`);
    return new Response("Try again.", { status: 500 });
  }
  return new Response(null, { status: 204 });
}
