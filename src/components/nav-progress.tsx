"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * A thin bar along the top of the window while the next page loads, so a click is answered at
 * once even when the page itself takes a moment. It starts when a link to another page of this
 * site is clicked or a search is sent and ends when the address has changed (the new page is on screen). The bar is
 * drawn by CSS from `data-navigating` on <html> (globals.css); the filter form shows it too
 * (`data-filtering`, src/components/auto-submit.tsx). Wrap in <Suspense> (it reads the query string).
 */
/** The wait is over (or given up on): no bar, no spinning button. */
function endWait() {
  document.documentElement.removeAttribute("data-navigating");
  for (const el of Array.from(document.querySelectorAll("[data-busy]"))) el.removeAttribute("data-busy");
}

export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";

  // The address changed: the page asked for is showing.
  useEffect(endWait, [pathname, search]);

  useEffect(() => {
    // From now on this handles the bar (the early script in src/app/layout.tsx steps aside).
    (window as unknown as { __navReady?: boolean }).__navReady = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      let to: URL;
      try { to = new URL(a.href, location.href); } catch { return; }
      if (to.origin !== location.origin) return;
      if (to.pathname === location.pathname && to.search === location.search) return; // same page (or just a #part)
      if (to.pathname.startsWith("/api/")) return; // a file to download, not a page
      document.documentElement.setAttribute("data-navigating", "");
      clearTimeout(timer);
      // Never left running: a cancelled or failed navigation ends the bar by itself.
      timer = setTimeout(endWait, 12_000);
    };
    // A search form sent to a page of this site (the home search, the search box on /jobs).
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement | null;
      if (!form || form.method.toLowerCase() !== "get" || form.target === "_blank") return;
      let to: URL;
      try { to = new URL(form.action || location.href, location.href); } catch { return; }
      if (to.origin !== location.origin || to.pathname.startsWith("/api/")) return;
      const params = new URLSearchParams();
      new FormData(form, e.submitter).forEach((v, k) => { if (typeof v === "string") params.append(k, v); });
      if (to.pathname === location.pathname && params.toString() === location.search.slice(1)) return;
      e.submitter?.setAttribute("data-busy", "");
      document.documentElement.setAttribute("data-navigating", "");
      clearTimeout(timer);
      timer = setTimeout(endWait, 12_000);
    };
    // In the capture phase: the site's own links cancel the browser's navigation (they load the page
    // in the background), which would otherwise look like "nothing to wait for" from here.
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      clearTimeout(timer);
    };
  }, []);
  return null;
}
