/**
 * Phones and tablets: one row of small flags above the headline, from countries where these employers post
 * most. Decorative, so hidden from screen readers. The same flat style as every other flag on the site
 * (src/components/flag.tsx): a plain rectangle with slightly rounded corners and a hairline edge.
 * Wide screens show the flag ribbon and the "Where the jobs are now" card instead (src/components/hero-countries.tsx).
 * Files from public/flags (flag-icons).
 */
const CODES = ["us", "gb", "ch", "ke", "fr", "de", "it", "at", "jp", "in", "br", "za", "ng", "eg"];

/** The flat flag: rounded by 2–3px with a hairline edge, so white and pale flags keep their outline on the sky. */
const FLAT = "block shrink-0 rounded-[3px] object-cover shadow-[0_0_0_1px_rgba(11,31,58,0.12)]";

// One row of small flags, in view without scrolling; it fades out at the right edge (as many as the width
// holds), so it never wraps or pushes the search down much.
export function HeroFlags({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`flex gap-1.5 overflow-hidden p-px [mask-image:linear-gradient(to_right,#000_80%,transparent)] ${className}`}>
      {CODES.map((code) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={code} src={`/flags/${code}.svg`} alt="" width={32} height={24} decoding="async" className={`h-6 w-8 ${FLAT}`} />
      ))}
    </div>
  );
}
