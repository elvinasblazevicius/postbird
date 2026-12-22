"use client";

import { useEffect, useRef } from "react";

/**
 * What every contact and feedback form carries against spam, unseen by people (src/lib/spam.ts, src/app/feedback/actions.ts):
 * a field only a robot fills in, and how long the form was open when it was sent. Nothing about the visitor.
 */
export function SpamTrap() {
  const ms = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const opened = performance.now();
    const form = ms.current?.form;
    const onSubmit = () => { if (ms.current) ms.current.value = String(Math.round(performance.now() - opened)); };
    // Before React reads the form (capture).
    form?.addEventListener("submit", onSubmit, true);
    return () => form?.removeEventListener("submit", onSubmit, true);
  }, []);
  return (
    <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
      <label>Leave empty<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label>
      <input ref={ms} type="hidden" name="open_ms" defaultValue="" />
    </div>
  );
}
