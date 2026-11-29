"use client";

import { useState, useSyncExternalStore } from "react";
import { SEEN_KEY } from "./tracking";

const read = () => {
  try {
    return window.localStorage.getItem(SEEN_KEY);
  } catch {
    return "unavailable";
  }
};

/**
 * On the privacy page: turn the "visited before" mark (tracking.tsx visitedBefore) off or back on
 * for this browser. Off keeps only the word "off", so the browser is never marked again.
 */
export function SeenMarkChoice() {
  const [, rerender] = useState(0);
  const value = useSyncExternalStore(() => () => {}, read, () => null);
  if (value === "unavailable") return null;
  const off = value === "off";
  function set(next: "off" | null) {
    try {
      if (next) window.localStorage.setItem(SEEN_KEY, next);
      else window.localStorage.removeItem(SEEN_KEY);
    } catch { /* storage blocked: nothing to change */ }
    rerender((n) => n + 1);
  }
  return (
    <button type="button" onClick={() => set(off ? null : "off")} className="mt-1 min-h-11 rounded-lg border border-rule px-4 text-[0.95rem] font-medium text-ink hover:border-accent hover:text-accent">
      {off ? "Turn the visited-before mark back on" : "Turn off the visited-before mark in this browser"}
    </button>
  );
}
