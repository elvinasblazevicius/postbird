"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { backTarget, LIST_RETURN_KEY, listToRemember, parseListReturn, type ListReturn } from "@/lib/list-return";

/**
 * On every page (src/app/layout.tsx): a plain click on a link to a vacancy keeps the address of the
 * page it was clicked on, so the vacancy page's "← Jobs" can lead back there (src/lib/list-return.ts).
 */
export function ListMemory() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // A new tab or window (modifier keys) starts without this tab's history: nothing to go back to.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank") return;
      let to: URL;
      try { to = new URL(a.href, location.href); } catch { return; }
      if (to.origin !== location.origin) return;
      const keep = listToRemember(location, to);
      if (!keep) return;
      try { sessionStorage.setItem(LIST_RETURN_KEY, JSON.stringify(keep)); } catch { /* storage blocked: the link goes to /jobs */ }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null;
}

/**
 * "← Jobs" on a vacancy page (phones): back to the list the visitor came from, with their search and
 * their place in it (the browser's back when they came straight from it), else /jobs. Rendered as
 * /jobs on the server; the remembered list is read once the page is in the browser.
 */
export function BackToListLink({ className }: { className: string }) {
  const pathname = usePathname() ?? "";
  const [stored, setStored] = useState<ListReturn | null>(null);
  useEffect(() => {
    let v: ListReturn | null = null;
    try { v = parseListReturn(sessionStorage.getItem(LIST_RETURN_KEY)); } catch { /* storage blocked */ }
    // After the first paint, so the server's /jobs link and this one match while the page hydrates.
    const t = setTimeout(() => setStored(v), 0);
    return () => clearTimeout(t);
  }, [pathname]);
  const target = backTarget(stored, pathname);
  return (
    <Link
      href={target.href}
      prefetch={false}
      onClick={(e) => {
        if (!target.history || window.history.length < 2 || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        window.history.back();
      }}
      className={className}
    >
      <span aria-hidden="true">←</span> {target.label}
    </Link>
  );
}
