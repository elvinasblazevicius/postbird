/** The ribbon's flags, in three rows: places these employers post most, headquarters first. */
const RIBBON = [
  ["ch", "ke", "us", "be", "fr", "ua"],
  ["et", "jo", "it", "at", "jp", "in"],
  ["br", "za", "ng", "sn", "th", "ca"],
];

/**
 * Wide screens, beside the headline: three staggered rows of gently waving flags, muted and fading out at both
 * ends, so the top of the page feels international without competing with the search or the card below.
 * The real flag files (public/flags), never drawn flags, so every flag is exactly right. Decorative.
 * The wave is a fixed shape: the flags of a row rise and fall along a gentle curve, each turned a little with it and
 * shaded like folded cloth; nothing moves.
 */
/** Height (px) and turn (degrees) of each flag along a row's wave. */
const WAVE = [0, -7, -10, -6, 2, 8, 9, 4];
const TILT = [-4, -3, 0, 3, 4, 2, -2, -4];

export function HeroFlagRibbon({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`flag-ribbon pointer-events-none select-none ${className}`}>
      {RIBBON.map((row, r) => (
        <div key={r} className="flag-ribbon-row" style={{ marginLeft: `${r * 1.25}rem` }}>
          {row.map((code, i) => (
            <span key={code} className="flag-ribbon-flag" style={{ ["--lift" as string]: `${WAVE[(i + r * 2) % WAVE.length]}px`, ["--tilt" as string]: `${TILT[(i + r * 2) % TILT.length]}deg` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/flags/${code}.svg`} alt="" width={72} height={48} decoding="async" loading="lazy" />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
