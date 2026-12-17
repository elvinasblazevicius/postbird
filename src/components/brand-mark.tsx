/**
 * 193 Flags logo (concept 43, chosen 13 December 2026 after three independent reviews): three navy
 * flagpoles, square-cut and rising left to right (1 : 1.3 : 1.6 since the 17 December 2026 refinement), flying sky blue, coral
 * and gold flags (brighter colours chosen 16 December 2026, option B; the gold is the site's one gold), with no box behind them and no digits. Many nations, and a career going up.
 * No round tops on the poles, so the row doesn't read as the official flag line of an organisation.
 *
 * One drawing, several files; change them together by running `python3 scripts/build-logo.py`, which writes
 * every file below (the PNGs need rsvg-convert), then raise the email logo's ?v= in src/lib/email-templates.ts:
 *  - public/logo.svg: this mark in the header and footer, and in the share images (src/lib/og.tsx);
 *  - src/app/icon.svg: the browser-tab icon: flatter flags, thicker and shorter poles so it holds at
 *    16 px, and lighter colours with white poles on dark browser tabs;
 *  - public/email-logo.png (96 × 96, the tab icon's drawing on a white rounded square), public/icon-192.png and icon-512.png (the
 *    logo with white poles on a navy rounded square), icon-maskable-512.png and src/app/apple-icon.png (the same on navy, full
 *    bleed): PNG exports for emails and phones' home screens;
 *  - src/lib/email-logo-data.ts: the email logo as a data: image, for the example email inside the site's pages.
 * Refined 17 December 2026: sturdier poles (5.3 and 7 units of 64), bigger flags with a deeper wave and softly rounded
 * corners, and a steeper rise (1 : 1.3 : 1.6), so the mark reads as one compact shape at 40px and still shows its
 * flags at 16–32px.
 */
export function BrandMark({ className = "" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a small static SVG; next/image adds nothing here.
  return <img src="/logo.svg" alt="" width={64} height={64} className={className} />;
}
