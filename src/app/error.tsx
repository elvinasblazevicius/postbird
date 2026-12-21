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
    // One automatic retry, not a loop: a second failure within half a minute shows the message. Without
    // storage the retry can't be remembered across the reload, so there is none (the message at once).
    let retry = false;
    try {
      const last = Number(sessionStorage.getItem(RETRY_KEY)) || 0;
      if (Date.now() - last >= 30_000) {
        sessionStorage.setItem(RETRY_KEY, String(Date.now()));
        retry = true;
      }
    } catch {
      retry = false;
    }
    if (!retry) {
      const t = window.setTimeout(() => setRetrying(false), 0);
      return () => window.clearTimeout(t);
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
