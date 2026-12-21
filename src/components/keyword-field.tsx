"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { splitKeywords } from "@/lib/keywords";


/**
 * A field that searched while the cursor was in it: the jobs page then rebuilds its filter form from the new
 * address, which replaces this field, so the new one takes the cursor back, with whatever was typed meanwhile.
 */
let refocus: { id: string; text: string; until: number } | null = null;

/**
 * The "What" field with several keywords: type one and press comma or Add, and it becomes a chip
 * under the field (removable with its ×); a vacancy matching any chip is shown (textCondition in
 * src/lib/jobs.ts). Enter adds what is typed as a chip (and, in a form that searches as it changes or with
 * `submitOnEnter`, searches); Enter on the empty field sends the form. What is still typed is searched too. The form gets one
 * value, `q`, the keywords joined by commas. Removing a chip sends a change event, so a form that
 * searches as filters change (FilterForm) searches again.
 */
/** The hint under every keyword box (the home search, the jobs page and its phone box): one wording everywhere. */
export const KEYWORD_HINT = "Separate keywords with commas.";
/** Under the box once a keyword is chosen: a second keyword widens the search (any of them), which people don't expect. */
export const KEYWORDS_ANY_HINT = "Matches any of these keywords.";

export function KeywordField({ id, name = "q", defaultValue, placeholder = "Job title or keyword", inputClassName, form, label, labelClassName, searchOnChange = false, submitOnEnter = false, titleOnly, chipsBelow = false, hintClassName = "mt-1 text-xs text-slate" }: {
  id: string;
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  inputClassName: string;
  /** For a field outside its form (the phone keyword box). */
  form?: string;
  /** With `form`: search as soon as a keyword is added or removed (the jobs page). */
  searchOnChange?: boolean;
  /** Enter with a keyword typed adds it and sends the form in one step (the home search), as on the jobs pages. */
  submitOnEnter?: boolean;
  /** Shows "In job titles only" under the field (checked or not); undefined hides it. */
  titleOnly?: boolean;
  /** Chips under the field (the home search, where fields sit side by side). */
  chipsBelow?: boolean;
  label?: string;
  labelClassName?: string;
  /** The classes of the "separate with commas" hint, shown directly under the box. */
  hintClassName?: string;
}) {
  const start = splitKeywords(defaultValue);
  // Every keyword is a chip, also a single one, so the field is always free for the next.
  const [chips, setChips] = useState<string[]>(start);
  // What was typed while the search this field started was loading (see `refocus`).
  const [text, setText] = useState(() => (refocus && refocus.id === id && Date.now() <= refocus.until ? refocus.text : ""));
  const hintId = useId();
  // False in the server's HTML and until the page's scripts have taken over the field: until then the
  // box itself is sent as a keyword, so a search typed early (a slow phone, or no JavaScript) still counts.
  // Whatever was typed before then is taken over, so the box isn't emptied when the scripts take over.
  const [hydrated, setHydrated] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const typed = inputRef.current?.value ?? "";
    if (typed) setText((t) => t || typed);
    setHydrated(true);
  }, []);
  const value = [...chips, text.trim()].filter(Boolean).join(", ");

  // Takes the cursor back after the search it started rebuilt the form (see `refocus`).
  useEffect(() => {
    if (!refocus || refocus.id !== id) return;
    const { until } = refocus;
    refocus = null;
    if (Date.now() <= until) (document.getElementById(id) as HTMLInputElement | null)?.focus();
  }, [id]);

  function notify() {
    const typing = document.activeElement?.id === id;
    // After React has written the new value, let the form know it changed. A field outside its form
    // (the phone keyword box) sends that form itself: the change event can't reach it.
    requestAnimationFrame(() => {
      if (typing) refocus = { id, text: (document.getElementById(id) as HTMLInputElement | null)?.value ?? "", until: Date.now() + 15_000 };
      document.getElementById(`${id}-value`)?.dispatchEvent(new Event("change", { bubbles: true }));
      if (form && searchOnChange) (document.getElementById(form) as HTMLFormElement | null)?.requestSubmit();
    });
  }
  function add(submit = false) {
    const more = splitKeywords(text).filter((k) => !chips.some((c) => c.toLowerCase() === k.toLowerCase()));
    setText("");
    if (!more.length) {
      if (submit) sendForm();
      return;
    }
    setChips([...chips, ...more].slice(0, 8));
    // A form that searches as its fields change (the jobs page's filters) searches again.
    notify();
    if (submit) sendForm();
  }
  /** Sends the field's form once React has written the new keywords into the hidden field. */
  function sendForm() {
    requestAnimationFrame(() => {
      const f = form ? (document.getElementById(form) as HTMLFormElement | null) : inputRef.current?.form;
      f?.requestSubmit();
    });
  }
  function remove(k: string) {
    setChips(chips.filter((c) => c !== k));
    notify();
  }

  const chipList = chips.length ? (
        <ul className={`${chipsBelow ? "mt-2" : "mb-2"} flex flex-wrap gap-1.5`} aria-label="Keywords: vacancies matching any of them are shown">
          {chips.map((k) => (
            // The same chip as a chosen place or organization (multi-combobox.tsx) and the Filters line above the results (ChipLink in jobs-browser.tsx).
            <li key={k} className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-accent/40 bg-tint py-1 pl-3.5 pr-1.5 text-sm font-semibold text-ink hover:border-accent">
              <span className="min-w-0 truncate">{k}</span>
              <button type="button" onClick={() => remove(k)} aria-label={`Remove ${k}`} className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-paper text-accent before:absolute before:-inset-2.5 before:content-[''] hover:bg-accent hover:text-white focus-visible:bg-accent focus-visible:text-white">
                <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              </button>
            </li>
          ))}
        </ul>
  ) : null;
  return (
    <div>
      {label ? <label htmlFor={id} className={labelClassName}>{label}</label> : null}
      {/* Above the field, like the chosen places and organizations (below it in the home search). */}
      {chipsBelow ? null : chipList}
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          type="search"
          value={text}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;]/.test(v)) {
              const parts = v.split(/[,;]/);
              const last = parts.pop() ?? "";
              const more = parts.map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s && !chips.some((c) => c.toLowerCase() === s.toLowerCase()));
              if (more.length) {
                setChips([...chips, ...more].slice(0, 8));
                // A form that searches as its fields change searches again, as when Enter adds a keyword.
                notify();
              }
              setText(last.trimStart());
            } else setText(text ? v : v.trimStart());
            // Typing on while the results load: the new field gets it too.
            if (refocus?.id === id) refocus.text = (e.target as HTMLInputElement).value;
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !text && chips.length) { setChips(chips.slice(0, -1)); notify(); }
            // Enter adds what is typed as a keyword (and, with submitOnEnter, searches); on an empty field it sends the form.
            if (e.key === "Enter" && text.trim() && !e.nativeEvent.isComposing) { e.preventDefault(); add(submitOnEnter && !searchOnChange); }
          }}
          placeholder={chips.length ? "Or another keyword" : placeholder}
          aria-describedby={hintId}
          autoComplete="off"
          className={`${inputClassName} ${text.trim() ? "pr-[5.5rem]" : ""}`}
          form={form}
          name={hydrated ? undefined : name}
        />
        {text.trim() ? (
          <button type="button" onClick={() => add()} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md bg-brand px-3 py-1 text-sm font-semibold text-white hover:bg-accent">
            + Add
          </button>
        ) : null}
      </div>
      {/* data-autosubmit: a form that searches as its fields change (AutoSubmit) searches when a chip is added or removed. */}
      <input type="hidden" id={`${id}-value`} name={name} value={value} form={form} data-autosubmit="true" />
      {chipsBelow ? chipList : null}
      {/* Directly under the box: how to give several keywords; then "In job titles only". */}
      {/* The short hint stays on one line (the home search's column is exactly its width on small laptops). */}
      <p id={hintId} className={`${hintClassName} whitespace-nowrap`}>
        {chips.length ? KEYWORDS_ANY_HINT : KEYWORD_HINT}
      </p>
      {titleOnly !== undefined ? (
        <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            name="intitle"
            value="1"
            form={form}
            defaultChecked={titleOnly}
            // A box outside its form (the phone) sends the form itself; inside it, the form's own change handling does.
            onChange={() => { if (form && searchOnChange) (document.getElementById(form) as HTMLFormElement | null)?.requestSubmit(); }}
            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
          In job titles only
        </label>
      ) : null}
    </div>
  );
}
