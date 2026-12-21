"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

/**
 * Shown when a page fails on the server. Most failures are a database that is briefly slow to answer
 * (a few seconds now and then), so the page first tries once more by itself, out of sight; only if
 * that fails too does it ask the visitor to try again.
 */
const RETRY_KEY = "pb_page_retry";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [retrying, setRetrying] = useState(true);
  useEffect(() => {
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(RETRY_KEY)) || 0;
    } catch {
      /* no storage: one retry per page view */
    }
    // One automatic retry, not a loop: a second failure within half a minute shows the message.
    if (Date.now() - last < 30_000) {
      const t = window.setTimeout(() => setRetrying(false), 0);
      return () => window.clearTimeout(t);
    }
    try {
      sessionStorage.setItem(RETRY_KEY, String(Date.now()));
    } catch {
      /* no storage */
    }
    const t = window.setTimeout(() => window.location.reload(), 1500);
    return () => window.clearTimeout(t);
  }, []);
  if (retrying) {
    return (
      <div className="wrap-text py-24" role="status">
        <p className="text-lg text-slate">Loading…</p>
      </div>
    );
  }
  return (
    <div className="wrap-text py-24">
      <h1 className="text-ink">This page couldn&apos;t load</h1>
      <p className="mt-3 text-lg text-slate">Something went wrong while loading vacancies. Try again in a moment.</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <button onClick={() => reset()} className="btn btn-primary">Try again</button>
        <Link href="/" className="btn btn-quiet">Go to the homepage</Link>
      </div>
    </div>
  );
}
