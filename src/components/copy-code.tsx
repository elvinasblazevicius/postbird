"use client";

import { useState } from "react";

/** A discount code that copies with one tap (phones can't easily select text). */
export function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => {});
      }}
      className="inline-flex items-center gap-1.5 rounded border border-dashed border-field bg-paper px-1.5 py-0.5 align-baseline font-semibold tracking-wide text-ink hover:border-accent"
    >
      {code}
      <span className="text-xs font-medium text-accent" aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}
