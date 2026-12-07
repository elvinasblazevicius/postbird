"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * The logo: goes to the home page, and on the home page itself reloads it (back to the top, the
 * search form cleared), as people expect from a site's logo.
 */
export function HomeLink({ className, children, ariaLabel }: { className?: string; children: React.ReactNode; ariaLabel?: string }) {
  const path = usePathname();
  return (
    <Link
      href="/"
      className={className}
      aria-label={ariaLabel}
      onClick={(e) => {
        if (path !== "/" || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        window.scrollTo(0, 0);
        window.location.reload();
      }}
    >
      {children}
    </Link>
  );
}
