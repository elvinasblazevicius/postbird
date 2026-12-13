import type { Metadata } from "next";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

/**
 * The admin's own, bare look. The public header and footer are part of the site's one root layout
 * (src/app/layout.tsx), which every page shares, so they can't be left out of the admin's HTML without moving every
 * public page into a route group of its own. Instead they are switched off here with `display: none`: links that
 * aren't displayed never come into view, so they are never prefetched (about 40 billed requests per admin page
 * before). The admin's own links are never prefetched either (`A` in ./ui.tsx), and "View site" leads back.
 *
 * Also here, because they only concern the admin:
 *  - `.admin-stack` (Table's `stack`): under 640px each table row is a card, its cells one under another;
 *  - `.admin-fold` (Fold): a section that is folded on phones and always open from 640px.
 */
const ADMIN_CSS = `
body:has([data-admin]) > header,
body:has([data-admin]) > footer,
body:has([data-admin]) > div[aria-hidden="true"]:has(+ footer) { display: none; }

details.admin-fold > summary { cursor: pointer; }
@media (min-width: 640px) {
  @supports selector(details::details-content) {
    details.admin-fold::details-content { content-visibility: visible; display: block; }
    details.admin-fold > summary { list-style: none; pointer-events: none; }
    details.admin-fold > summary::-webkit-details-marker { display: none; }
  }
}

@media (max-width: 639.98px) {
  .admin-stack { overflow: visible; border: 0; border-radius: 0; background: transparent; }
  .admin-stack table, .admin-stack tbody { display: block; }
  .admin-stack thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .admin-stack tr { display: block; border: 1px solid var(--rule); border-radius: 0.75rem; background: var(--paper); padding: 0.75rem 1rem; }
  .admin-stack tr + tr { margin-top: 0.75rem; }
  .admin-stack td { display: block; min-width: 0; max-width: none; padding: 0.2rem 0; white-space: normal; overflow-wrap: anywhere; }
  .admin-stack td[data-label]::before { content: attr(data-label); display: block; font-size: 0.75rem; line-height: 1.2; color: var(--slate); }
  .admin-stack td:empty { display: none; }
}
`;

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-admin className="min-h-dvh bg-mist/60">
      <style dangerouslySetInnerHTML={{ __html: ADMIN_CSS }} />
      {children}
    </div>
  );
}
