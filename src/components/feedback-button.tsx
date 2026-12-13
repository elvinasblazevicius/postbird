"use client";

import { usePathname } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { feedbackAction, type FeedbackState } from "@/app/feedback/actions";

const initial: FeedbackState = { status: "idle", message: "" };

/**
 * Feedback on every page except admin: a 40px round button with a speech-bubble icon at the bottom-right,
 * clear of the filter column (left) and a vacancy's Apply panel (top right); it opens a short form.
 * Messages go where the /feedback page's go: stored, listed in Admin → Feedback and emailed to the
 * contact address, with the page they were sent from.
 *
 * It never sits on the page's content:
 *  - wide screens (1376px and up) have a margin beside the content, and it stands in it;
 *  - laptops (1024px to 1375px) have only a 24px gutter, so it is docked at the screen's edge with that
 *    much showing, and slides fully into view when pointed at or focused;
 *  - phones and tablets have no room at all, so it stays out of the way until the visitor scrolls up or
 *    reaches the end of the page (the footer leaves room for it there).
 * Out of the way, it is still in the tab order and shows itself when it takes the keyboard's focus.
 */
/** Phones and tablets: whether the button is shown. Only after scrolling up, or at the end of the page. */
export function feedbackShown(s: { y: number; lastY: number; viewport: number; pageHeight: number }): boolean {
  const atEnd = s.y + s.viewport >= s.pageHeight - 80;
  return atEnd || s.y < s.lastY;
}

export function FeedbackButton() {
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(feedbackAction, initial);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const check = (first = false) => {
      const y = window.scrollY;
      const pageHeight = document.documentElement.scrollHeight;
      const atEnd = y + window.innerHeight >= pageHeight - 80;
      // Small movements don't count (a thumb resting on the screen), except arriving at the end of the page.
      if (!first && Math.abs(y - last) < 12 && !atEnd) return;
      setShown(feedbackShown({ y, lastY: first ? y : last, viewport: window.innerHeight, pageHeight }));
      last = y;
    };
    // A page shorter than the screen is at its end from the start. Asked after the first paint, as a scroll would.
    const first = requestAnimationFrame(() => check(true));
    const onScroll = () => check();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(first);
      window.removeEventListener("scroll", onScroll);
    };
  }, [path]);

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector("textarea")?.focus();
    // Escape closes it and gives the keyboard's focus back to the button.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); toggle.current?.focus(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (path.startsWith("/admin")) return null;

  return (
    // A vacancy's page has a sticky Apply bar at the bottom on smaller screens: sit above it there.
    <div
      data-feedback-button=""
      className={`group/fb fixed bottom-4 z-40 flex flex-col items-end transition-[transform,opacity] duration-200 print:hidden max-lg:right-2 lg:max-[1375.98px]:right-0 min-[1376px]:right-4 ${/^\/jobs\/[^/]+$/.test(path) ? "max-lg:bottom-20" : ""} ${shown || open ? "" : "max-lg:pointer-events-none max-lg:translate-y-16 max-lg:opacity-0 max-lg:focus-within:pointer-events-auto max-lg:focus-within:translate-y-0 max-lg:focus-within:opacity-100"}`}
    >
      {open ? (
        <div ref={box} role="dialog" aria-label="Send feedback" className="mb-2 w-[min(22rem,calc(100vw-1.5rem))] lg:max-[1375.98px]:mr-2 rounded-xl border border-rule bg-paper p-4 shadow-xl">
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
                <textarea name="message" required minLength={5} maxLength={2000} rows={4} defaultValue={state.values?.message} className="field mt-1" />
              </label>
              <label className="block text-sm text-ink">
                Your email <span className="text-slate">(optional, if you&apos;d like a reply)</span>
                <input name="email" type="email" defaultValue={state.values?.email} className="field mt-1" />
              </label>
              {state.status === "error" ? <p className="text-sm text-red-700" role="alert">{state.message}</p> : null}
              <button disabled={pending} className="btn btn-primary w-full">
                {pending ? "Sending…" : "Send feedback"}
              </button>
            </form>
          )}
        </div>
      ) : null}
      <button
        ref={toggle}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="Send feedback"
        title="Send feedback"
        // Laptops: docked at the edge, 24px showing (the page's gutter); fully in view when pointed at, focused or open.
        className={`grid h-10 w-10 place-items-center rounded-full border border-field bg-paper text-ink shadow-[0_2px_8px_rgba(11,31,58,0.16)] transition-transform duration-150 hover:border-accent hover:text-accent lg:max-[1375.98px]:translate-x-4 lg:max-[1375.98px]:hover:-translate-x-2 lg:max-[1375.98px]:focus-visible:-translate-x-2 ${open ? "lg:max-[1375.98px]:!-translate-x-2" : ""}`}
      >
        <svg viewBox="0 0 20 20" className={`h-[18px] w-[18px] transition-transform duration-150 lg:max-[1375.98px]:-translate-x-2 lg:max-[1375.98px]:group-hover/fb:translate-x-0 lg:max-[1375.98px]:group-focus-within/fb:translate-x-0 ${open ? "lg:max-[1375.98px]:!translate-x-0" : ""}`} aria-hidden="true"><path d="M3.5 4.5h13v8.5h-7l-3.5 3v-3H3.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
      </button>
    </div>
  );
}
