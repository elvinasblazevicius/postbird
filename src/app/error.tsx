"use client";

import Link from "next/link";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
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
