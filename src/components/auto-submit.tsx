"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * What to put back when the form is drawn again for the new address: focus on the box just ticked,
 * and the folded sections (data-fold) that were open.
 */
let restore: { formId: string; field?: { name: string; value: string }; open: string[]; scroll?: boolean } | null = null;

/**
 * New results in: when their heading (the count) is out of view, above or below (a short list
 * beside a long filter column leaves the footer in view), bring it back so the change shows; the
 * filters stay where they are (the sidebar is sticky).
 */
function showResults() {
  const h = document.getElementById("results-heading");
  if (!h) return;
  // The results' top (the filters-in-use row above the count), just under the sticky site header.
  const target = h.closest("section") ?? h;
  const header = Array.from(document.querySelectorAll("header")).find((e) => getComputedStyle(e).position === "sticky");
  const below = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
  const top = target.getBoundingClientRect().top;
  if (top >= below + 4 && h.getBoundingClientRect().top <= window.innerHeight - 120) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: Math.max(0, top + window.scrollY - below - 12), behavior: reduce ? "auto" : "smooth" });
}

/** The `lg` breakpoint (64rem): from it up the jobs pages' filters sit in a sticky column and apply as they change. */
export const WIDE_QUERY = "(min-width: 64rem)";
const isWide = () => typeof window.matchMedia === "function" && window.matchMedia(WIDE_QUERY).matches;

/**
 * Applies the filter form without a full page load: the new results are fetched in the background
 * and swapped in, the page keeps its scroll position (unless `keepScroll` is off) and the results
 * dim while they load. Submits on a select or checkbox change, or when a field marked
 * data-autosubmit (the type-ahead pickers, src/components/multi-combobox.tsx) says its choice
 * changed; text fields still use the button/Enter. Without JavaScript the form is a plain GET form.
 * Empty fields are left out so shared URLs stay short and readable.
 *
 * "wide" for `onChange` or `keepScroll`: on from the `lg` breakpoint up, off below it, checked when
 * the change or the submit happens (one form serves both layouts; the layout itself is CSS).
 * A panel that opened to show the form on phones (a details element in it or marked
 * data-panel-for="<formId>") closes when the results are shown, unless the scroll is kept.
 */
export function AutoSubmit({ formId, onChange: submitOnChange = true, keepScroll = true }: { formId: string; onChange?: boolean | "wide"; keepScroll?: boolean | "wide" }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const root = document.documentElement;
    if (pending) root.setAttribute("data-filtering", "");
    else {
      root.removeAttribute("data-filtering");
      for (const el of Array.from(document.querySelectorAll("[data-busy]"))) el.removeAttribute("data-busy");
    }
    return () => root.removeAttribute("data-filtering");
  }, [pending]);

  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    // Filters apply as they change: the "Show jobs" button has nothing left to do (globals.css hides it).
    // With "wide" only on wide screens (globals.css hides the button from the breakpoint up).
    if (submitOnChange) form.setAttribute("data-live", submitOnChange === "wide" ? "wide" : "");

    if (restore?.formId === formId) {
      const { field, open, scroll } = restore;
      restore = null;
      // The form is drawn afresh for the new address (its key is the address), so the results are in: show them.
      if (scroll) requestAnimationFrame(() => requestAnimationFrame(showResults));
      for (const d of Array.from(form.querySelectorAll<HTMLDetailsElement>("details[data-fold]"))) if (open.includes(d.dataset.fold!)) d.open = true;
      const match = field && (field.name.startsWith("combobox:")
        ? form.querySelector<HTMLElement>(`input[data-combobox-input="${field.name.slice(9)}"]`) ?? undefined
        : Array.from(form.elements).find((el) => {
          const f = el as HTMLInputElement;
          return f.name === field.name && f.type !== "hidden" && (f.type !== "checkbox" || f.value === field.value);
        }) as HTMLElement | undefined);
      match?.focus({ preventScroll: true });
    }
    let changed: { name: string; value: string } | undefined;

    const onChange = (e: Event) => {
      const t = e.target as HTMLElement;
      if (!(submitOnChange === "wide" ? isWide() : submitOnChange)) return;
      if (t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && t.type === "checkbox") || t.dataset?.autosubmit === "true") {
        const f = t as HTMLInputElement;
        // A place or organization picker has no name of its own: remember which one it is.
        changed = f.name ? { name: f.name, value: f.value } : t.dataset.field ? { name: `combobox:${t.dataset.field}`, value: "" } : undefined;
        form.requestSubmit();
      }
    };
    const onSubmit = (e: SubmitEvent) => {
      e.preventDefault();
      const keep = keepScroll === "wide" ? isWide() : keepScroll;
      // A field of this form outside it (the jobs page's keyword box, with its form attribute) that
      // searched by itself: the focus goes back to it too.
      if (!changed) {
        const a = document.activeElement as HTMLInputElement | null;
        if (a && a.form === form && !form.contains(a) && a.name && a.type === "checkbox") changed = { name: a.name, value: a.value };
      }
      // The button pressed shows a spinner until the results are in (globals.css), on phones too, where the results are below the fold.
      e.submitter?.setAttribute("data-busy", "");
      restore = {
        formId,
        scroll: keep,
        field: changed,
        open: Array.from(form.querySelectorAll<HTMLDetailsElement>("details[data-fold]")).filter((d) => d.open).map((d) => d.dataset.fold!),
      };
      changed = undefined;
      const params = new URLSearchParams();
      // The same choice is never sent twice (a picker's typed text can add a field the form already has).
      const seen = new Set<string>();
      for (const [k, v] of new FormData(form)) {
        if (typeof v !== "string" || !v.trim() || seen.has(`${k}=${v}`)) continue;
        seen.add(`${k}=${v}`);
        params.append(k, v);
      }
      const qs = params.toString();
      const action = new URL(form.action, location.href);
      // A panel that opened to show the form (on phones) closes when the results are shown.
      if (!keep) {
        form.closest("details")?.removeAttribute("open");
        document.querySelector(`details[data-panel-for="${formId}"]`)?.removeAttribute("open");
      }
      startTransition(() => router.push(`${action.pathname}${qs ? `?${qs}` : ""}`, { scroll: !keep }));
    };
    form.addEventListener("change", onChange);
    form.addEventListener("submit", onSubmit);
    return () => {
      form.removeEventListener("change", onChange);
      form.removeEventListener("submit", onSubmit);
    };
  }, [formId, submitOnChange, keepScroll, router]);
  return null;
}
