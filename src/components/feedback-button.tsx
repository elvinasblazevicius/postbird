"use client";

import { usePathname } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { feedbackAction, type FeedbackState } from "@/app/feedback/actions";

const initial: FeedbackState = { status: "idle", message: "" };

/**
 * "Feedback" on every page except admin: a small button in the bottom-left corner (the right is
 * where the cookie notice and phone thumbs are) that opens a short form. Messages go where the
 * /feedback page's go: stored, listed in Admin → Feedback and emailed to the contact address, with
 * the page they were sent from.
 */
export function FeedbackButton() {
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(feedbackAction, initial);
  const box = useRef<HTMLDivElement>(null);
  // Phones: out of the way while scrolling down (it covered the start of job titles), back when scrolling up.
  const [tucked, setTucked] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 12) return;
      setTucked(y > last && y > 120);
      last = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector("textarea")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (path.startsWith("/admin")) return null;
  const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-[0.95rem] text-ink focus:border-accent focus:outline-none";

  return (
    // A vacancy's page has a sticky Apply bar at the bottom on smaller screens: sit above it there.
    <div data-feedback-button="" className={`fixed bottom-4 left-4 z-40 transition-[transform,opacity] duration-200 print:hidden ${/^\/jobs\/[^/]+$/.test(path) ? "max-lg:bottom-20" : ""} ${tucked && !open ? "max-sm:pointer-events-none max-sm:invisible max-sm:translate-y-16 max-sm:opacity-0" : ""}`}>
      {open ? (
        <div ref={box} role="dialog" aria-label="Send feedback" className="mb-2 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-rule bg-paper p-4 shadow-xl">
          <div className="flex items-start justify-between gap-3">
            <strong className="text-ink">Feedback</strong>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="-mr-1 -mt-1 grid h-8 w-8 place-items-center rounded-full text-slate hover:bg-mist hover:text-ink">×</button>
          </div>
          {state.status === "success" ? (
            <p className="mt-2 text-[0.95rem] text-ink" role="status">Thank you. Every message is read.</p>
          ) : (
            <form action={action} className="mt-2 space-y-3">
              <input type="hidden" name="kind" value="other" />
              <input type="hidden" name="page" value={path} />
              <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
              <label className="block text-sm text-ink">
                What could be better, or what&apos;s missing?
                <textarea name="message" required minLength={5} maxLength={2000} rows={4} defaultValue={state.values?.message} className={field} />
              </label>
              <label className="block text-sm text-ink">
                Your email <span className="text-slate">(optional, if you&apos;d like a reply)</span>
                <input name="email" type="email" defaultValue={state.values?.email} className={field} />
              </label>
              {state.status === "error" ? <p className="text-sm text-red-700" role="alert">{state.message}</p> : null}
              <button disabled={pending} className="w-full rounded-lg bg-brand px-4 py-2.5 font-semibold text-white hover:bg-accent disabled:opacity-60">
                {pending ? "Sending…" : "Send feedback"}
              </button>
            </form>
          )}
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        // On a phone only the icon, so it covers less of the cards.
        className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-paper px-3.5 py-2 text-sm font-semibold text-ink shadow-md hover:border-accent hover:text-accent max-sm:h-11 max-sm:w-11 max-sm:justify-center max-sm:p-0"
      >
        <svg viewBox="0 0 20 20" className="h-4 w-4 max-sm:h-5 max-sm:w-5" aria-hidden="true"><path d="M3.5 4.5h13v8.5h-7l-3.5 3v-3H3.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
        <span className="max-sm:sr-only">Feedback</span>
      </button>
    </div>
  );
}
