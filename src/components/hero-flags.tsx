/**
 * Phones and tablets: one row of small flags above the headline, from countries where these employers post
 * most. Decorative, so hidden from screen readers. The same flat style as every other flag on the site
 * (src/components/flag.tsx): a plain rectangle with slightly rounded corners and a hairline edge.
 * Wide screens show the flag ribbon and the "Where the jobs are now" card instead (src/components/hero-countries.tsx).
 * Files from public/flags (flag-icons).
 */
const CODES = ["us", "gb", "ch", "ke", "fr", "de", "it", "at", "jp", "in", "br", "za", "ng", "eg"];

/** The flat flag: rounded by 2–3px with a hairline edge, so white and pale flags keep their outline on the blue hero. */
const FLAT = "block shrink-0 rounded-[3px] object-cover shadow-[0_0_0_1px_rgba(11,31,58,0.12)]";

// One row of small flags, in view without scrolling: as many whole flags as the width holds (the rest wrap onto a
// second line that is cut off), so no flag is half-shown or faded into the blue behind it.
export function HeroFlags({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`flex h-[26px] flex-wrap gap-x-1.5 gap-y-4 overflow-hidden p-px ${className}`}>
      {CODES.map((code) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={code} src={`/flags/${code}.svg`} alt="" width={32} height={24} decoding="async" className={`h-6 w-8 ${FLAT}`} />
      ))}
    </div>
  );
}
