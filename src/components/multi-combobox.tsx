"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Flag } from "./flag";

/** `keys`: other names the option is found by when typing (acronyms and aliases: "IOM", "USA", "DRC"). */
/** `flag`: a country code, shown as a small flag before the name (countries in the Where field). */
export type ComboOption = { value: string; name: string; count?: number; keys?: string[]; flag?: string };
export type ComboGroup = { label: string; options: ComboOption[] };

/** Most options listed at once; typing narrows the rest down. */
const SHOWN = 60;

/** Phones, where the on-screen keyboard takes half the screen (Tailwind's sm breakpoint). */
const SMALL_SCREEN = "(max-width: 639.98px)";
/** The sticky site header's height: the list never opens up behind it. */
const HEADER_PX = 72;
/** Room the list needs to be useful: a few options (it is at most max-h-72, 288px). */
const LIST_MIN_PX = 180;

/**
 * Whether the list opens above the field: only when the room below it (down to the keyboard or the
 * screen's foot) is too small for a few options and there is more room above (below the header).
 */
export function listOpensUpward({ fieldTop, fieldBottom, viewTop, viewBottom }: { fieldTop: number; fieldBottom: number; viewTop: number; viewBottom: number }): boolean {
  const below = viewBottom - fieldBottom;
  const above = fieldTop - viewTop;
  return below < LIST_MIN_PX && above > below;
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** True once the page has hydrated (false on the server and during hydration), so the no-JS form is what is first rendered. */
const noop = () => () => {};
function useHydrated() {
  return useSyncExternalStore(noop, () => true, () => false);
}

/**
 * A type-ahead multi-select (the ARIA combobox pattern: a text input that controls a listbox) for
 * the Organization and Where fields. Each choice becomes a chip and a hidden field of the same name
 * as the native selects it replaces, so the URL parameters are identical ("where=region-africa&where=kenya",
 * "org=unicef"). `children` is the no-JavaScript fallback (the native selects), rendered on the
 * server and until the page has hydrated.
 *
 * Keyboard: Down/Up open the list and move through it, Enter adds the highlighted option, Escape
 * closes the list (or clears the text), Backspace in an empty field removes the last chip. Text
 * left in the field is never thrown away silently: on leaving the field or submitting the form it
 * becomes a choice when it names exactly one option; otherwise the form waits and says so. Each
 * chip has its own remove button. Additions and removals are announced in a polite live region.
 * In a form with AutoSubmit (the desktop filter panel), a change applies at once (data-autosubmit).
 */
/** Choices with nothing open today, fetched once when the picker is first used (/api/filter-options): which list, and its group's label. */
export type ComboExtra = { list: "orgs" | "countries"; label: string };

let extraLists: Promise<{ orgs: [string, string, string[]][]; countries: [string, string, string, string[]][] }> | null = null;
/** The lists, asked for once per page (shared by every picker on it). */
function loadExtraLists() {
  extraLists ??= fetch("/api/filter-options").then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  }).catch(() => {
    // Asked again the next time a picker is used.
    extraLists = null;
    return { orgs: [], countries: [] };
  });
  return extraLists;
}

export function MultiCombobox({ name, label, idPrefix, groups: given, chosen: initial, max, placeholder, itemNoun, itemsNoun, anyHint, noMatchHint, children, chipsBelow = false, extra }: {
  /** Also offer every organization or country with nothing open today, in a group of its own after the others. */
  extra?: ComboExtra;
  /** Under "No … match": what to do instead (the alert sign-up: try the name as a keyword). */
  noMatchHint?: string;
  /** The chosen ones under the field instead of above it (the home search, where fields sit side by side). */
  chipsBelow?: boolean;
  name: string;
  label: string;
  idPrefix: string;
  groups: ComboGroup[];
  chosen: string[];
  max: number;
  placeholder: string;
  itemNoun: string;
  itemsNoun: string;
  /** "Jobs in any of the places you choose." */
  anyHint: string;
  children: React.ReactNode;
}) {
  const hydrated = useHydrated();
  const uid = useId();
  const base = `${idPrefix}-${name}-combo`;
  const ids = { label: `${base}-label${uid}`, input: `${base}${uid}`, list: `${base}-list${uid}`, hint: `${base}-hint${uid}` };
  const [chosen, setChosen] = useState<string[]>(initial);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [announce, setAnnounce] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const changeRef = useRef<HTMLDivElement>(null);

  // Phones: the list opens under the field, where the on-screen keyboard can hide it. On focus the field is
  // scrolled to the top of the screen (under the header), and while the list is open it opens upward when
  // there is more room above the field than below it in the part of the screen the keyboard leaves.
  const [placement, setPlacement] = useState<{ upward: boolean; room: number } | null>(null);
  const upward = Boolean(placement?.upward);
  const onFocusSmall = () => {
    if (!window.matchMedia(SMALL_SCREEN).matches) return;
    // After the keyboard has started to open (the browser's own scroll comes first).
    setTimeout(() => changeRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 300);
  };
  useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    const place = () => {
      const el = inputRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const top = vv ? vv.offsetTop : 0;
      const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      const up = listOpensUpward({ fieldTop: r.top, fieldBottom: r.bottom, viewTop: top + HEADER_PX, viewBottom: bottom });
      // The list no taller than the room on its side, so it never runs under the header or the keyboard.
      setPlacement({ upward: up, room: Math.floor(up ? r.top - top - HEADER_PX : bottom - r.bottom) - 8 });
    };
    place();
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    window.addEventListener("scroll", place, { passive: true });
    return () => {
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
      window.removeEventListener("scroll", place);
    };
  }, [open]);

  // The extra choices (see `extra`), once fetched: those not already listed, as "(0)".
  const [extraOptions, setExtraOptions] = useState<ComboOption[]>([]);
  const wantExtra = () => {
    if (!extra || extraOptions.length) return;
    void loadExtraLists().then((l) => {
      const have = new Set(given.flatMap((g) => g.options.map((o) => o.value)));
      const opts = extra.list === "orgs"
        ? l.orgs.map(([value, n, keys]) => ({ value, name: n, count: 0, keys }))
        : l.countries.map(([value, n, code, keys]) => ({ value, name: n, count: 0, flag: code, keys }));
      setExtraOptions(opts.filter((o) => !have.has(o.value)));
    });
  };
  const groups = useMemo(() => (extra && extraOptions.length ? [...given, { label: extra.label, options: extraOptions }] : given), [given, extra, extraOptions]);

  const byValue = useMemo(() => new Map(groups.flatMap((g) => g.options.map((o) => [o.value, o] as const))), [groups]);
  const nameOf = (v: string) => byValue.get(v)?.name ?? v;

  // The options that match what is typed (any word starting with it first, then anywhere in the name), not yet chosen.
  const { shown, hidden } = useMemo(() => {
    const q = fold(query.trim());
    let total = 0;
    const out: { label: string; options: ComboOption[] }[] = [];
    for (const g of groups) {
      const matches = g.options.filter((o) => !chosen.includes(o.value) && (!q || fold(o.name).includes(q) || Boolean(o.keys?.some((k) => fold(k).startsWith(q)))));
      if (q) {
        // An acronym or short name that starts with the text first ("uni": UNICEF), then a name that
        // does, then any word that does, then the rest; the list's own order within each.
        const rank = (o: ComboOption) => {
          const name = fold(o.name);
          if (o.keys?.some((k) => fold(k).startsWith(q)) || (/^[A-Z0-9-]{2,10}$/.test(o.name) && name.startsWith(q))) return 0;
          if (name.startsWith(q)) return 1;
          return name.split(/[^a-z0-9]+/).some((w) => w.startsWith(q)) ? 2 : 3;
        };
        matches.sort((a, b) => rank(a) - rank(b));
      }
      const room = Math.max(0, SHOWN - total);
      if (matches.length && room) out.push({ label: g.label, options: matches.slice(0, room) });
      total += matches.length;
    }
    const listed = out.reduce((n, g) => n + g.options.length, 0);
    return { shown: out, hidden: total - listed };
  }, [groups, chosen, query]);
  const flat = shown.flatMap((g) => g.options);
  const activeIndex = Math.min(active, Math.max(0, flat.length - 1));
  const optionId = (i: number) => `${base}-opt-${i}${uid}`;
  const full = chosen.length >= max;

  /** Tell a form with AutoSubmit that the choice changed (after React has updated the hidden fields). */
  const changed = () => {
    setTimeout(() => changeRef.current?.dispatchEvent(new Event("change", { bubbles: true })), 0);
  };
  const add = (o: ComboOption) => {
    if (full || chosen.includes(o.value)) return;
    const next = [...chosen, o.value];
    setChosen(next);
    setQuery("");
    setOpen(false);
    setActive(0);
    setAnnounce(`${o.name} added. ${next.length} of ${max} ${itemsNoun} chosen.`);
    changed();
  };
  const remove = (value: string, refocus = true) => {
    const next = chosen.filter((v) => v !== value);
    setChosen(next);
    setAnnounce(`${nameOf(value)} removed. ${next.length ? `${next.length} of ${max} ${itemsNoun} chosen.` : `No ${itemsNoun} chosen.`}`);
    if (refocus) inputRef.current?.focus();
    changed();
  };

  /** The one option the typed text names: an exact name or alias, or the only option that matches. Null when none or several. */
  const resolve = (text: string): ComboOption | null => {
    const q = fold(text.trim());
    if (!q || full) return null;
    const all = groups.flatMap((g) => g.options).filter((o) => !chosen.includes(o.value));
    const exact = all.filter((o) => fold(o.name) === q || o.keys?.some((k) => fold(k) === q));
    if (exact.length === 1) return exact[0];
    const partial = all.filter((o) => fold(o.name).includes(q) || o.keys?.some((k) => fold(k).startsWith(q)));
    return partial.length === 1 ? partial[0] : null;
  };
  const [unresolved, setUnresolved] = useState("");

  // Submitting with text still in the field: take it as a choice when it names one option (the
  // hidden field is added to the form at once, so this very submit carries it); otherwise stop
  // the submit and say why, instead of searching everywhere as if nothing had been typed.
  const queryRef = useRef(query);
  const resolveRef = useRef(resolve);
  useEffect(() => {
    queryRef.current = query;
    resolveRef.current = resolve;
  });
  useEffect(() => {
    const onSubmit = (e: Event) => {
      const form = changeRef.current?.closest("form");
      const text = queryRef.current.trim();
      if (!form || e.target !== form || !text) return;
      const o = resolveRef.current(text);
      if (o) {
        const field = document.createElement("input");
        field.type = "hidden";
        field.name = name;
        field.value = o.value;
        field.dataset.typed = "true";
        changeRef.current!.appendChild(field);
        setChosen((c) => (c.includes(o.value) ? c : [...c, o.value]));
        setQuery("");
        setTimeout(() => field.remove(), 0);
      } else {
        e.preventDefault();
        e.stopPropagation();
        setUnresolved(text);
        setOpen(true);
        inputRef.current?.focus();
      }
    };
    document.addEventListener("submit", onSubmit, true);
    return () => document.removeEventListener("submit", onSubmit, true);
  }, [name]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(e.key === "ArrowDown" ? 0 : Math.max(0, flat.length - 1));
        return;
      }
      if (!flat.length) return;
      setActive((activeIndex + (e.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length);
    } else if (e.key === "Enter") {
      // With the list open, Enter picks the highlighted option; otherwise it submits the form as usual.
      if (open && flat[activeIndex]) {
        e.preventDefault();
        add(flat[activeIndex]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
      } else if (query) {
        e.preventDefault();
        setQuery("");
      }
    } else if (e.key === "Backspace" && !query && chosen.length) {
      remove(chosen[chosen.length - 1]);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  if (!hydrated) return <>{children}</>;

  // Where each group's options start in the flat list (for the option ids and the highlight).
  const starts = shown.map((_, gi) => shown.slice(0, gi).reduce((n, g) => n + g.options.length, 0));
  const chipList = chosen.length ? (
        <ul className={`${chipsBelow ? "mt-2" : "mb-2"} flex flex-wrap gap-1.5`} aria-label={`Chosen ${itemsNoun}`}>
          {chosen.map((v) => (
            <li key={v} className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-accent/40 bg-tint py-1 pl-3.5 pr-1.5 text-sm font-semibold text-ink hover:border-accent">
              <span className="inline-flex min-w-0 items-center gap-1.5"><Flag code={byValue.get(v)?.flag} /><span className="truncate">{nameOf(v)}</span></span>
              <button
                type="button"
                onClick={() => remove(v)}
                aria-label={`Remove ${nameOf(v)}`}
                className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-paper text-accent before:absolute before:-inset-2.5 before:content-[''] hover:bg-accent hover:text-white focus-visible:bg-accent focus-visible:text-white"
              >
                <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              </button>
            </li>
          ))}
        </ul>
  ) : null;
  return (
    <div ref={changeRef} data-autosubmit="true" data-combobox="" data-field={name} role="group" aria-labelledby={ids.label} className="scroll-mt-[5.25rem]">
      <label id={ids.label} htmlFor={ids.input} className="mb-1.5 block text-sm font-medium text-ink">{label}</label>
      {chosen.map((v) => <input key={v} type="hidden" name={name} value={v} />)}
      {chipsBelow ? null : chipList}
      <div className="relative">
        <input
          ref={inputRef}
          id={ids.input}
          type="text"
          role="combobox"
          aria-expanded={open && !full}
          aria-controls={ids.list}
          aria-autocomplete="list"
          aria-activedescendant={open && flat.length && !full ? optionId(activeIndex) : undefined}
          aria-describedby={ids.hint}
          readOnly={full}
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder={full ? `Up to ${max} ${itemsNoun}` : chosen.length ? `Add another ${itemNoun}` : placeholder}
          data-combobox-input={name}
          onChange={(e) => {
            setQuery(e.target.value);
            setUnresolved("");
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => { setOpen(false); wantExtra(); onFocusSmall(); }}
          onClick={() => !full && setOpen((o) => !o)}
          onBlur={() => {
            setOpen(false);
            // Text left in the field that names one option becomes that choice.
            const o = resolve(query);
            if (o) add(o);
          }}
          onKeyDown={onKeyDown}
          className="field pr-8 read-only:bg-mist"
        />
        <svg viewBox="0 0 12 12" className="pointer-events-none absolute right-3 top-1/2 h-3 w-3 -translate-y-1/2 text-slate" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
        <ul
          id={ids.list}
          role="listbox"
          aria-label={label}
          hidden={!open || full}
          data-upward={upward ? "" : undefined}
          style={placement && placement.room < 288 ? { maxHeight: Math.max(120, placement.room) } : undefined}
          className={`absolute inset-x-0 z-30 max-h-72 overflow-y-auto rounded-lg border border-rule bg-paper py-1 text-[0.95rem] shadow-[0_8px_24px_rgba(14,31,61,0.12)] ${upward ? "bottom-full mb-1" : "top-full mt-1"}`}
        >
          <li role="presentation" className="px-3 pb-1 pt-2 text-xs font-medium text-slate">
            {chosen.length ? `${chosen.length} chosen. Pick another, or press Escape.` : `Choose one or more ${itemsNoun}.`}
          </li>
          {shown.map((g, gi) => (
            <li key={g.label || gi} role="presentation">
              {g.label ? <div id={`${base}-g${gi}${uid}`} role="presentation" className="px-3 pb-1 pt-2 text-xs font-medium text-slate">{g.label}</div> : null}
              <ul role="group" aria-labelledby={g.label ? `${base}-g${gi}${uid}` : undefined} aria-label={g.label ? undefined : label}>
                {g.options.map((o, oi) => {
                  const i = starts[gi] + oi;
                  const isActive = i === activeIndex;
                  return (
                    <li
                      key={o.value}
                      id={optionId(i)}
                      role="option"
                      aria-selected={isActive}
                      // Keep the focus in the input while choosing with the mouse.
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseMove={() => setActive(i)}
                      onClick={() => add(o)}
                      className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 ${isActive ? "bg-mist text-accent" : "text-ink"}`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        {/* A tick box, so the list reads as "choose one or more". */}
                        <span aria-hidden="true" className={`h-4 w-4 shrink-0 rounded-[4px] border ${isActive ? "border-accent" : "border-field"} bg-paper`} />
                        {/* Only while the list is open: it is built (hidden) on every page, and each flag is a request. */}
                        {open ? <Flag code={o.flag} /> : null}
                        <span className="min-w-0">{o.name}</span>
                      </span>
                      {o.count !== undefined ? <span className="shrink-0 text-sm tabular-nums text-slate">{o.count}</span> : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {!flat.length ? <li role="presentation" className="px-3 py-2 text-slate">No {itemsNoun} match &ldquo;{query}&rdquo;{noMatchHint ? <span className="mt-0.5 block text-sm">{noMatchHint}</span> : null}</li> : null}
          {hidden > 0 ? <li role="presentation" className="px-3 py-2 text-xs text-slate">{hidden} more: keep typing to narrow the list</li> : null}
        </ul>
      </div>
      {chipsBelow ? chipList : null}
      <p id={ids.hint} data-combobox-hint="" className="mt-1 text-xs text-slate">
        {full ? `Up to ${max} ${itemsNoun}. Remove one to add another.` : <>You can choose several.<span className="sr-only"> Type to search, or press the down arrow for the list. {anyHint}.</span></>}
      </p>
      {unresolved ? (
        <p role="alert" className="mt-1 text-sm font-medium text-signal">
          &ldquo;{unresolved}&rdquo; isn&apos;t in the list. Pick {itemNoun === "organization" ? "an" : "a"} {itemNoun} from the list, or clear the field.
        </p>
      ) : null}
      <p className="sr-only" aria-live="polite">{announce}</p>
    </div>
  );
}
