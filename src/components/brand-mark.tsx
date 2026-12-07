/**
 * 193 Flags logo: three flagpoles rising left to right, each with an invented flag (none is a
 * real country's), on a gold ground line, on the site's deep navy. A career going up, among the
 * flags of the world.
 *
 * One drawing, several files; change them together:
 *  - public/logo.svg: this mark in the header and footer (an <img>, so the flags' clip paths never
 *    clash between two copies on one page);
 *  - src/app/icon.svg: the same file, as the browser-tab icon and in the share images (src/lib/og.tsx);
 *  - public/email-logo.png (96 × 96), public/icon-192.png, icon-512.png, icon-maskable-512.png and
 *    src/app/apple-icon.png: PNG exports for emails and phones' home screens.
 */
export function BrandMark({ className = "" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a small static SVG; next/image adds nothing here.
  return <img src="/logo.svg" alt="" width={64} height={64} className={className} />;
}
