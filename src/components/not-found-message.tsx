import Link from "next/link";

/** The standard "page not found" message (site-wide 404 and unknown vacancy links). */
export function NotFoundMessage() {
  return (
    <div className="wrap-text py-24">
      <h1 className="text-ink">This page isn&apos;t here</h1>
      <p className="mt-3 text-lg text-slate">
        The vacancy may have closed and been removed, or the link is mistyped.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/jobs" className="btn btn-primary">Browse open jobs</Link>
        <Link href="/" className="btn btn-quiet">Go to the homepage</Link>
      </div>
    </div>
  );
}
