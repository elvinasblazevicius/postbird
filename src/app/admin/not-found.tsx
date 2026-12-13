import { A } from "./ui";

/**
 * An admin address that doesn't exist (an import that was cleared, a mistyped link). Kept inside the admin's own
 * layout: the site's 404 page would bring back the public header and footer, and their prefetching.
 */
export default function AdminNotFound() {
  return (
    <div className="mx-auto max-w-[78rem] px-4 py-16 sm:px-6">
      <h1 className="text-[1.9rem] font-semibold text-ink">Not found</h1>
      <p className="mt-3 text-sm text-slate">This admin page doesn&apos;t exist, or what it showed has been cleared (import logs are kept for a limited time).</p>
      <p className="mt-4"><A href="/admin" className="text-sm font-medium text-accent hover:underline">Back to the overview</A></p>
    </div>
  );
}
