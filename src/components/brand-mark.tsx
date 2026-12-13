/**
 * 193 Flags logo (concept C9, chosen 13 December 2026): three navy flagpoles with round tops, rising
 * left to right, flying coral, blue and gold flags, with no box behind them. A career going up, among
 * the flags of the world. The colours are the site's: ink, brand blue and highlight gold, plus coral.
 *
 * One drawing, several files; change them together:
 *  - public/logo.svg: this mark in the header and footer, and in the share images (src/lib/og.tsx);
 *  - src/app/icon.svg: the browser-tab icon, the same drawing with thicker poles so it holds at 16 px,
 *    and white poles on dark browser tabs;
 *  - public/email-logo.png (96 × 96, transparent), public/icon-192.png and icon-512.png (on a white
 *    rounded square), icon-maskable-512.png and src/app/apple-icon.png (on white, full bleed): PNG
 *    exports for emails and phones' home screens.
 */
export function BrandMark({ className = "" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a small static SVG; next/image adds nothing here.
  return <img src="/logo.svg" alt="" width={64} height={64} className={className} />;
}
