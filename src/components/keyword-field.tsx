"use client";

import { useId, useState } from "react";
import { splitKeywords } from "@/lib/keywords";

export { splitKeywords };

/**
 * The "What" field with several keywords: type one and press comma or Add, and it becomes a chip
 * under the field (removable with its ×); a vacancy matching any chip is shown (textCondition in
 * src/lib/jobs.ts). What is still typed is searched too, so Enter just searches. The form gets one
 * value, `q`, the keywords joined by commas. Removing a chip sends a change event, so a form that
 * searches as filters change (FilterForm) searches again.
 */
export function KeywordField({ id, name = "q", defaultValue, placeholder = "Job title or keyword", inputClassName, form, label, labelClassName }: {
  id: string;
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  inputClassName: string;
  /** For a field outside its form (the phone keyword box). */
  form?: string;
  label?: string;
  labelClassName?: string;
}) {
  const start = splitKeywords(defaultValue);
  // One keyword stays in the field to edit; several become chips.
  const [chips, setChips] = useState<string[]>(start.length > 1 ? start : []);
  const [text, setText] = useState(start.length === 1 ? start[0] : "");
  const hintId = useId();
  const value = [...chips, text.trim()].filter(Boolean).join(", ");

  function notify() {
    // After React has written the new value, let the form know it changed.
    requestAnimationFrame(() => document.getElementById(`${id}-value`)?.dispatchEvent(new Event("change", { bubbles: true })));
  }
  function add() {
    const more = splitKeywords(text).filter((k) => !chips.some((c) => c.toLowerCase() === k.toLowerCase()));
    if (!more.length) return;
    setChips([...chips, ...more].slice(0, 8));
    setText("");
  }
  function remove(k: string) {
    setChips(chips.filter((c) => c !== k));
    notify();
  }

  return (
    <div>
      {label ? <label htmlFor={id} className={labelClassName}>{label}</label> : null}
      <div className="relative">
        <input
          id={id}
          type="search"
          value={text}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;]/.test(v)) {
              const parts = v.split(/[,;]/);
              const last = parts.pop() ?? "";
              const more = parts.map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s && !chips.some((c) => c.toLowerCase() === s.toLowerCase()));
              if (more.length) setChips([...chips, ...more].slice(0, 8));
              setText(last.trimStart());
            } else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !text && chips.length) setChips(chips.slice(0, -1));
          }}
          placeholder={chips.length ? "Add another keyword" : placeholder}
          aria-describedby={hintId}
          autoComplete="off"
          className={`${inputClassName} ${text.trim() ? "pr-16" : ""}`}
          form={form}
        />
        {text.trim() ? (
          <button type="button" onClick={add} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md border border-rule bg-paper px-2 py-1 text-sm font-medium text-accent hover:border-accent">
            + Add
          </button>
        ) : null}
      </div>
      <input type="hidden" id={`${id}-value`} name={name} value={value} form={form} />
      {chips.length ? (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Keywords: vacancies matching any of them are shown">
          {chips.map((k) => (
            <li key={k} className="inline-flex items-center gap-1 rounded-full border border-[#9fb4cc] bg-paper py-0.5 pl-3 pr-1 text-sm text-ink">
              {k}
              <button type="button" onClick={() => remove(k)} aria-label={`Remove ${k}`} className="grid h-6 w-6 place-items-center rounded-full text-slate hover:bg-mist hover:text-ink">×</button>
            </li>
          ))}
        </ul>
      ) : null}
      <p id={hintId} className="mt-1 text-xs text-slate">
        {chips.length ? "Vacancies matching any of these are shown." : "Several? Type one, then a comma or Add."}
      </p>
    </div>
  );
}
