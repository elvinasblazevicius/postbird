"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { SpamTrap } from "@/components/spam-trap";
import { feedbackAction, type FeedbackState } from "../feedback/actions";

const field = "field";
const initial: FeedbackState = { status: "idle", message: "" };
const TOPICS: [string, string][] = [
  ["question", "A question about the site"],
  ["alerts", "My alerts or account"],
  ["billing", "Billing or my subscription"],
  ["listing", "A wrong or closed vacancy"],
  ["problem", "Something isn't working"],
  ["partnership", "Partnership or press"],
  ["other", "Something else"],
];

/** /contact: a message to the team, with the address to reply to (src/app/feedback/actions.ts). */
export function ContactForm({ topic = "question", page }: { topic?: string; page: string | null }) {
  const [state, action, pending] = useActionState(feedbackAction, initial);
  // "Write to us" under another answer changes the topic and keeps what was typed.
  const known = TOPICS.some(([v]) => v === topic) ? topic : "question";
  const [choice, setChoice] = useState(known);
  const [from, setFrom] = useState(known);
  if (from !== known) { setFrom(known); setChoice(known); }
  // React empties a form after it is sent, also when the answer is an error: the chosen topic is put back.
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => { if (select.current) select.current.value = choice; }, [state, choice]);
  // Opened from one of those links: the keyboard and screen readers go on at the form, not at the answers.
  useEffect(() => { if (window.location.hash === "#write") document.getElementById("write-h")?.focus({ preventScroll: true }); }, [topic]);
  if (state.status === "success") {
    return (
      <p role="status" className="rounded-xl border border-sky-rule bg-sky-wash px-4 py-3 text-ink">
        Thank you, your message is on its way. We reply by email, usually within three working days.
      </p>
    );
  }
  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="kind" value="contact" />
      {page ? <input type="hidden" name="page" value={page} /> : null}
      <SpamTrap />
      <div>
        <label htmlFor="ct-topic" className="mb-1.5 block text-sm font-medium text-ink">What is it about?</label>
        <select ref={select} id="ct-topic" name="topic" value={choice} onChange={(e) => setChoice(e.target.value)} className={field}>
          {TOPICS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="ct-message" className="mb-1.5 block text-sm font-medium text-ink">Your message</label>
        <textarea id="ct-message" name="message" defaultValue={state.values?.message} required minLength={5} maxLength={2000} rows={6} placeholder={choice === "listing" ? (page?.startsWith("/jobs/") ? "What's wrong with it?" : "Paste the link to the vacancy and say what's wrong") : undefined} className={field} />
      </div>
      <div>
        <label htmlFor="ct-email" className="mb-1.5 block text-sm font-medium text-ink">Your email address</label>
        <input id="ct-email" name="email" type="email" defaultValue={state.values?.email} required autoComplete="email" placeholder="you@example.com" className={field} />
        <p className="mt-1.5 text-sm text-slate">For your subscription, use the address your alerts go to.</p>
      </div>
      {state.status === "error" ? <p role="alert" className="text-sm text-[#9b1c1c]">{state.message}</p> : null}
      <button disabled={pending} className="btn btn-primary">
        {pending ? "Sending…" : "Send message"}
      </button>
    </form>
  );
}
