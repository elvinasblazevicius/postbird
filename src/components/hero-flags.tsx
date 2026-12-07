/**
 * The home page's flags: thirty countries where these employers post most (headquarters cities and
 * large duty stations), each once. Decorative, so hidden from screen readers. Phones show the first
 * two rows, unrotated; wide screens the whole tilted mosaic. Files from public/flags (flag-icons).
 */
const CODES = [
  "us", "gb", "ch", "ke", "fr", "de",
  "it", "at", "jp", "in", "br", "za",
  "ng", "eg", "et", "sn", "jo", "lb",
  "th", "ph", "au", "ca", "mx", "co",
  "pa", "tr", "ua", "nl", "be", "dk",
];

export function HeroFlags({ className = "", strip = false }: { className?: string; strip?: boolean }) {
  if (strip) {
    // Phones: one row of small flags above the headline, in view without scrolling; it fades out at the
    // right edge (as many as the width holds), so it never wraps or pushes the search down much.
    return (
      <div aria-hidden="true" className={`flex gap-1.5 overflow-hidden [mask-image:linear-gradient(to_right,#000_80%,transparent)] ${className}`}>
        {CODES.slice(0, 14).map((code) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={code} src={`/flags/${code}.svg`} alt="" width={32} height={24} decoding="async"
            className="block h-6 w-8 shrink-0 rounded-[3px] object-cover shadow-[0_1px_3px_rgba(11,31,58,0.18)]" />
        ))}
      </div>
    );
  }
  return (
    <div aria-hidden="true" className={`grid grid-cols-6 gap-2 max-lg:max-w-md lg:-rotate-[4deg] lg:gap-3 ${className}`}>
      {CODES.map((code, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={code}
          src={`/flags/${code}.svg`}
          alt=""
          width={80}
          height={60}
          loading={i < 12 ? "eager" : "lazy"}
          decoding="async"
          className={`block aspect-[4/3] w-full rounded-md object-cover shadow-[0_2px_6px_rgba(11,31,58,0.16)] ${i % 2 === 1 ? "lg:mt-3.5" : ""} ${i >= 12 ? "max-lg:hidden" : ""}`}
        />
      ))}
    </div>
  );
}
