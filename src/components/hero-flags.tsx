/**
 * The home page's flags: thirty countries where these employers post most (headquarters cities and
 * large duty stations), each once. Decorative, so hidden from screen readers. One flat style, the same
 * as every other flag on the site (src/components/flag.tsx, the footer's row): a plain rectangle with
 * slightly rounded corners and a hairline edge, no tilt, no drop shadow, no gloss.
 *  - wide screens: an even grid of six by five beside the search box, from its top edge to its bottom
 *    edge (the page gives this element the box's height), a little faded so the search box leads;
 *  - phones and tablets: one row of small flags above the headline (`strip`).
 * Files from public/flags (flag-icons).
 */
const CODES = [
  "us", "gb", "ch", "ke", "fr", "de",
  "it", "at", "jp", "in", "br", "za",
  "ng", "eg", "et", "sn", "jo", "lb",
  "th", "ph", "au", "ca", "mx", "co",
  "pa", "tr", "ua", "nl", "be", "dk",
];

/** The flat flag: rounded by 2–3px with a hairline edge, so white and pale flags keep their outline on the sky. */
const FLAT = "block shrink-0 rounded-[3px] object-cover shadow-[0_0_0_1px_rgba(11,31,58,0.12)]";

export function HeroFlags({ className = "", strip = false }: { className?: string; strip?: boolean }) {
  if (strip) {
    // Phones: one row of small flags above the headline, in view without scrolling; it fades out at the
    // right edge (as many as the width holds), so it never wraps or pushes the search down much.
    return (
      <div aria-hidden="true" className={`flex gap-1.5 overflow-hidden p-px [mask-image:linear-gradient(to_right,#000_80%,transparent)] ${className}`}>
        {CODES.slice(0, 14).map((code) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={code} src={`/flags/${code}.svg`} alt="" width={32} height={24} decoding="async" className={`h-6 w-8 ${FLAT}`} />
        ))}
      </div>
    );
  }
  return (
    // Six columns and five rows spread evenly over the space given: the first row sits on the top edge, the last on the bottom.
    <div aria-hidden="true" className={`grid grid-cols-6 content-between justify-between gap-y-2 opacity-90 ${className}`}>
      {CODES.map((code, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={code} src={`/flags/${code}.svg`} alt="" width={48} height={36} loading={i < 12 ? "eager" : "lazy"} decoding="async" className={`h-9 w-12 ${FLAT}`} />
      ))}
    </div>
  );
}
