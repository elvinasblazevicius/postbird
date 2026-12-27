"use server";

import { headers } from "next/headers";
import { sql } from "@/lib/db";
import { clientIp, safeRateLimit } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email";
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { SPAM_FROM, spamScore } from "@/lib/spam";
import siteConfig from "@site-config";

/** `values`: what was sent, so a form shown again after an error keeps what the visitor typed. */
export type FeedbackState = { status: "idle" | "success" | "error"; message: string; values?: Record<string, string> };

const KINDS = { feature: "Feature request", problem: "Something isn't working", other: "Message from the site", contact: "Contact form", testimonial: "Experience shared" } as const;
/** What a contact-form message is about (its first line in the email and the admin list). */
const TOPICS = { question: "Question about the site", alerts: "Alerts or account", billing: "Billing or my subscription", listing: "Wrong or closed vacancy", problem: "Something isn't working", partnership: "Partnership or press", other: "Something else" } as const;
/** Messages emailed to the contact address in a day, at most, twice as many for billing (all of them are in Admin → Feedback). */
const MAX_EMAILED_A_DAY = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * A message from /feedback (a feature request, a problem, a story to share) or /contact: stored,
 * and forwarded to the contact address. A contact message needs an address to reply to; a shared
 * story may carry the name to show and the author's permission to quote it.
 */
export async function feedbackAction(_prev: FeedbackState, form: FormData): Promise<FeedbackState> {
  // Honeypot: real visitors never fill this hidden field.
  if (String(form.get("website") ?? "")) return { status: "success", message: "" };
  const kind = String(form.get("kind") ?? "feature") as keyof typeof KINDS;
  const topicKey = String(form.get("topic") ?? "") as keyof typeof TOPICS;
  const topic = kind === "contact" && topicKey in TOPICS ? TOPICS[topicKey] : null;
  const body = String(form.get("message") ?? "").trim().slice(0, 2000);
  const message = topic ? `[${topic}] ${body}` : body;
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  const page = String(form.get("page") ?? "").slice(0, 300) || null;
  const displayName = kind === "testimonial" ? String(form.get("display_name") ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || null : null;
  const quoteOk = kind === "testimonial" && form.get("quote_ok") === "1";
  const values = { message: body, email, topic: topicKey, display_name: displayName ?? "", quote_ok: quoteOk ? "1" : "", kind };
  const fail = (message: string): FeedbackState => ({ status: "error", message, values });
  if (!(kind in KINDS)) return fail("Choose what your message is about.");
  if (body.length < 5) return fail(kind === "feature" ? "Please write a few words about your idea." : "Please write a few words.");
  if (kind === "contact" && !email) return fail("Add your email address so we can reply.");
  if (email && !EMAIL_RE.test(email)) return fail(kind === "contact" ? "That email address doesn't look right." : "That email address doesn't look right. You can also leave it empty.");
  if (quoteOk && !displayName) return fail("Add the name to show with your words, or untick the box.");

  const limit = await safeRateLimit(`feedback:${clientIp(await headers())}`, 5, 3600);
  if (limit === "limited") return fail("Thanks, we've had several messages from this connection. Please try again in an hour.");
  if (limit === "error") return fail("Something went wrong on our side. Please try again in a minute.");

  // Looks like spam: kept apart in Admin → Feedback and not emailed. The sender is told the same either way.
  const openMs = Number.parseInt(String(form.get("open_ms") ?? ""), 10);
  let spam = false;
  let emailIt = true;
  try {
    const [seen] = await sql<{ same: boolean; today: number }[]>`
      select exists (select 1 from feedback where message = ${message} and email is distinct from ${email || null} and created_at > now() - interval '30 days') as same,
             (select count(*)::int from feedback where created_at > now() - interval '1 day'
                and not coalesce((to_jsonb(feedback)->>'spam')::boolean, false)) as today`;
    spam = spamScore({ message: body, openMs: Number.isFinite(openMs) ? openMs : null, repeated: seen.same, billing: topicKey === "billing" }) >= SPAM_FROM;
    // A flood from many connections: the messages are all in Admin, the inbox gets the day's first ones.
    emailIt = !spam && seen.today < (topicKey === "billing" ? 2 * MAX_EMAILED_A_DAY : MAX_EMAILED_A_DAY);
    await sql`insert into feedback (kind, message, email, page, display_name, quote_ok, spam) values (${kind}, ${message}, ${email || null}, ${page}, ${displayName}, ${quoteOk}, ${spam})`
      .catch(async (e: Error) => {
        // Before migration 070 is applied (the scheduled job applies it, minutes around the deploy).
        if (!/"spam"/.test(e.message)) throw e;
        await sql`insert into feedback (kind, message, email, page, display_name, quote_ok) values (${kind}, ${message}, ${email || null}, ${page}, ${displayName}, ${quoteOk})`;
      });
  } catch {
    return fail("Something went wrong on our side. Please try again in a minute.");
  }
  if (siteConfig.contactEmail && emailIt) {
    // A Premium member's message is marked, so it can be answered first (the address is as typed, not proven).
    const [member] = email ? await sql<{ x: number }[]>`select 1 as x from subscribers where email = ${email} and status <> 'pending' and billing_status = any(${LIVE_STATUSES}) limit 1`.catch(() => []) : [];
    const mark = member ? `[${siteConfig.premium.name}] ` : "";
    const quote = kind === "testimonial" ? `\nName to show: ${displayName ?? "-"}\nMay be quoted: ${quoteOk ? "yes (approve it in Admin → Feedback)" : "no"}` : "";
    const text = `${KINDS[kind]}\n\n${message}\n\nFrom: ${email || "(no address given)"}${member ? ` (a ${siteConfig.premium.name} member's address, as typed: check before refunding or cancelling)` : ""}\nPage: ${page ?? "-"}${quote}`;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    await sendEmail({
      to: siteConfig.contactEmail,
      subject: `${mark}${siteConfig.name}: ${KINDS[kind].toLowerCase()}`,
      text,
      html: `<p><strong>${esc(KINDS[kind])}</strong></p><p style="white-space:pre-wrap">${esc(message)}</p><p>From: ${esc(email || "(no address given)")}<br>Page: ${esc(page ?? "-")}${esc(quote).replace(/\n/g, "<br>")}</p>`,
      ...(email ? { headers: { "Reply-To": email } } : {}),
    }).catch(() => {});
  }
  return { status: "success", message: "" };
}
