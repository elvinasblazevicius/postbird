"use client";

import { useFormStatus } from "react-dom";

/**
 * Admin's "Mark dealt with": says it is working while the page reloads (a second or two), so a click never
 * looks like it did nothing, and can't be sent twice.
 */
export function DealtWithButton({ className, label = "Mark dealt with" }: { className: string; label?: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={`${className} disabled:cursor-wait disabled:text-slate disabled:no-underline`} disabled={pending} aria-live="polite">
      {pending ? "Marking…" : label}
    </button>
  );
}
