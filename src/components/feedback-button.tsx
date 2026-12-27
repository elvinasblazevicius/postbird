"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";

/**
 * "Contact us" on every page except admin: a 40px round button with an envelope icon at the bottom-right,
 * clear of the filter column (left) and a vacancy's Apply panel (top right). It leads to /contact, where the
 * answers to most questions stand above the form (the message then says which page it was sent from).
 *
 * It never sits on the page's content:
 *  - wide screens (1376px and up) have a margin beside the content, and it stands in it;
 *  - laptops (1024px to 1375px) have only a 24px gutter, so it is a flat tab of that width on the screen's edge;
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

  if (path.startsWith("/admin") || path === "/contact") return null;

  return (
    // A vacancy's page has a sticky Apply bar at the bottom on smaller screens: sit above it there.
    <div
      data-feedback-button=""
      className={`group/fb fixed bottom-4 z-40 flex flex-col items-end transition-[transform,opacity] duration-200 print:hidden max-lg:right-2 lg:max-[1375.98px]:right-0 min-[1376px]:right-4 ${/^\/jobs\/[^/]+$/.test(path) ? "max-lg:bottom-20" : ""} ${shown ? "" : "max-lg:pointer-events-none max-lg:translate-y-16 max-lg:opacity-0 max-lg:focus-within:pointer-events-auto max-lg:focus-within:translate-y-0 max-lg:focus-within:opacity-100"}`}
    >
      <Link
        href={path === "/" ? "/contact" : `/contact?from=${encodeURIComponent(path)}`}
        prefetch={false}
        aria-label="Contact us"
        title="Contact us"
        // Laptops: a flat tab on the screen's edge, as wide as the page's gutter, so it never covers the page.
        className={`grid h-10 w-10 place-items-center rounded-full border border-field bg-paper text-ink shadow-[0_2px_8px_rgba(11,31,58,0.16)] hover:border-accent hover:text-accent lg:max-[1375.98px]:h-11 lg:max-[1375.98px]:w-6 lg:max-[1375.98px]:rounded-l-lg lg:max-[1375.98px]:rounded-r-none lg:max-[1375.98px]:border-r-0`}
      >
        <svg viewBox="0 0 20 20" className="h-[18px] w-[18px] lg:max-[1375.98px]:h-4 lg:max-[1375.98px]:w-4" aria-hidden="true"><path d="M3 5h14v10H3z M3.4 5.6 10 10.8l6.6-5.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
      </Link>
    </div>
  );
}
