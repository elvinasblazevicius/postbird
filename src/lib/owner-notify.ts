import { sendEmail } from "@/lib/email";
import { absoluteUrl, siteConfig } from "@/lib/site";

/**
 * A short email to the site's owner when someone signs up, starts a Premium trial, pays for the
 * first time or cancels. The address is a Netlify setting, OWNER_NOTIFY_EMAIL, never in this
 * (public) code; without it nothing is sent. A failed send is only logged: the visitor or the
 * Paddle webhook never waits on it for long, and never fails because of it.
 */
export type OwnerNotice =
  | { kind: "free_signup"; email: string; weekly: boolean; source?: string | null }
  | { kind: "trial_started" | "first_payment" | "canceled"; email: string; plan?: string | null; source?: string | null };

const SUBJECT: Record<OwnerNotice["kind"], string> = {
  free_signup: "New free alert sign-up",
  trial_started: "New Premium trial",
  first_payment: "Premium: first payment",
  canceled: "Premium canceled",
};

export function ownerNoticeEmail(n: OwnerNotice, to: string, now = new Date()) {
  const lines = [
    `${SUBJECT[n.kind]} on ${siteConfig.name}.`,
    "",
    `Email: ${n.email}`,
    ...("plan" in n && n.plan ? [`Plan: ${n.plan === "month" ? "monthly" : n.plan === "quarter" ? "3 months" : n.plan}`] : []),
    ...(n.kind === "free_signup" ? [`Free emails: ${n.weekly ? "weekly digest" : "alerts"}`] : []),
    ...(n.source ? [`Came from: ${n.source}`] : []),
    `Time: ${now.toISOString().replace("T", " ").slice(0, 16)} UTC`,
    "",
    `Admin: ${absoluteUrl("/admin")}`,
  ];
  const text = lines.join("\n");
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return {
    to,
    subject: `${siteConfig.shortName}: ${SUBJECT[n.kind]}`,
    text,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#0b1f3a">${lines.map((l) => (l ? esc(l) : "&nbsp;")).join("<br>")}</div>`,
  };
}

export async function notifyOwner(n: OwnerNotice): Promise<void> {
  const to = process.env.OWNER_NOTIFY_EMAIL?.trim();
  if (!to) return;
  try {
    await sendEmail(ownerNoticeEmail(n, to), { timeoutMs: 4000 });
  } catch (e) {
    console.warn(`owner notice not sent: ${(e as Error).message}`);
  }
}
