"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { splitKeywords } from "@/lib/keywords";


/**
 * A field that searched (a searched keyword was removed): the jobs page then rebuilds its filter form from the new
 * address, which replaces this field. The new one takes over what was typed and added meanwhile, and the cursor.
 */
let carry: { id: string; text: string; added: string[]; focus: boolean; until: number } | null = null;
const carried = (id: string) => (carry && carry.id === id && Date.now() <= carry.until ? carry : null);
/** Most keywords one search can hold (splitKeywords). */
const MAX_KEYWORDS = 8;

/**
 * The "What" field with several keywords: type one and press comma or Add, and it becomes a chip
 * under the field (removable with its ×); a vacancy matching any chip is shown (textCondition in
 * src/lib/jobs.ts). Enter adds what is typed as a chip and never searches (the owner's rule, December 2026); Enter on
 * the empty field sends the form. What is still typed when Search is pressed is searched too. The form gets one
 * value, `q`, the keywords joined by commas. Removing a chip that was part of the
 * search on the page searches again.
 */
/** The hint under every keyword box (the home search, the jobs page and its phone box): one wording everywhere. */
export const KEYWORD_HINT = "Press Enter to add a keyword.";
/** Under the box once a keyword is chosen: a second keyword widens the search (any of them), which people don't expect. */
export const KEYWORDS_ANY_HINT = "Matches any of these keywords.";

export function KeywordField({ id, name = "q", defaultValue, placeholder = "Job title or keyword", inputClassName, form, label, labelClassName, searchOnChange = false, titleOnly, chipsBelow = false, hintClassName = "mt-1 text-xs text-slate" }: {
  id: string;
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  inputClassName: string;
  /** For a field outside its form (the phone keyword box). */
  form?: string;
  /**
   * With `form` (the jobs page): removing a keyword of the search on the page, or ticking "In job titles only",
   * searches again. Adding one never does: that waits for the Search button (or Enter on the empty box).
   */
  searchOnChange?: boolean;
  /** Shows "In job titles only" under the field (checked or not); undefined hides it. */
  titleOnly?: boolean;
  /** Chips under the field (the home search, where fields sit side by side). */
  chipsBelow?: boolean;
  label?: string;
  labelClassName?: string;
  /** The classes of the hint, shown directly under the box. */
  hintClassName?: string;
}) {
  const start = splitKeywords(defaultValue);
  // Every keyword is a chip, also a single one, so the field is always free for the next.
  const [chips, setChipsNow] = useState<string[]>(() => [...new Set([...start, ...(carried(id)?.added ?? [])])].slice(0, MAX_KEYWORDS));
  const [text, setTextNow] = useState(() => carried(id)?.text ?? "");
  // While a search this field started is loading, the next field needs to know both (see `carry`).
  function setChips(next: string[]) {
    setChipsNow(next);
    if (carry?.id === id) carry.added = next.filter((k) => !start.includes(k));
  }
  function setText(next: string) {
    setTextNow(next);
    if (carry?.id === id) carry.text = next;
  }
  const hintId = useId();
  // Said to screen readers when a keyword is added or removed.
  const [said, setSaid] = useState("");
  // False in the server's HTML and until the page's scripts have taken over the field: until then the
  // box itself is sent as a keyword, so a search typed early (a slow phone, or no JavaScript) still counts.
  // Whatever was typed before then is taken over, so the box isn't emptied when the scripts take over.
  const [hydrated, setHydrated] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const typed = inputRef.current?.value ?? "";
    if (typed) setTextNow((t) => t || typed);
    setHydrated(true);
  }, []);
  const value = [...chips, text.trim()].filter(Boolean).join(", ");

  // Takes the cursor back after the search it started rebuilt the form (see `carry`).
  useEffect(() => {
    const c = carried(id);
    if (carry?.id === id) carry = null;
    if (c?.focus) (document.getElementById(id) as HTMLInputElement | null)?.focus();
  }, [id]);

  /** Tells the form its value changed without asking it to search (what an alert will follow is said beside the box: FollowsLabel). */
  useEffect(() => {
    if (said) document.getElementById(`${id}-value`)?.dispatchEvent(new Event("input", { bubbles: true }));
  }, [said, chips, id]);

  /** After a keyword that is part of the search on the page is removed: the results follow. */
  function notify(left: string[]) {
    carry = { id, text, added: left.filter((k) => !start.includes(k)), focus: document.activeElement?.id === id, until: Date.now() + 15_000 };
    // After React has written the new value, let the form know it changed. A field outside its form
    // (the jobs page's keyword box) sends that form itself: the change event can't reach it.
    requestAnimationFrame(() => {
      document.getElementById(`${id}-value`)?.dispatchEvent(new Event("change", { bubbles: true }));
      if (form && searchOnChange) (document.getElementById(form) as HTMLFormElement | null)?.requestSubmit();
    });
  }
  function add() {
    const more = splitKeywords(text).filter((k) => !chips.some((c) => c.toLowerCase() === k.toLowerCase()));
    setText("");
    if (!more.length) return;
    addChips(more);
  }
  function addChips(more: string[]) {
    const fits = more.slice(0, Math.max(0, MAX_KEYWORDS - chips.length));
    if (fits.length) setChips([...chips, ...fits]);
    setSaid(`${fits.length ? `${fits.join(", ")} added. ` : ""}${fits.length < more.length ? `Up to ${MAX_KEYWORDS} keywords.` : ""}`.trim());
  }
  function remove(k: string) {
    const left = chips.filter((c) => c !== k);
    setChips(left);
    setSaid(`${k} removed`);
    // One added since the last search was never searched: the results don't change.
    if (start.includes(k)) notify(left);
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
              if (more.length) addChips(more);
              setText(last.trimStart());
            } else setText(text ? v : v.trimStart());
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !text && chips.length) remove(chips[chips.length - 1]);
            // Enter adds what is typed as a keyword; on an empty field it sends the form.
            if (e.key === "Enter" && text.trim() && !e.nativeEvent.isComposing) { e.preventDefault(); add(); }
          }}
          // A phone keyboard's Enter key says what it does: adds the word, or (empty box) searches.
          enterKeyHint={text.trim() ? "done" : "search"}
          placeholder={chips.length ? "Add another keyword" : placeholder}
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
      <p id={hintId} className={hintClassName}>
        {chips.length >= MAX_KEYWORDS ? `Up to ${MAX_KEYWORDS} keywords.` : chips.length > 1 ? KEYWORDS_ANY_HINT : KEYWORD_HINT}
      </p>
      <p role="status" className="sr-only">{said}</p>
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
