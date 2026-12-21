import Link from "next/link";
import { Flag } from "@/components/flag";

type Country = { slug: string; code: string; name: string; count: number };

/** Short names for the few countries whose full name doesn't fit a row of the card (the link still goes to the full page). */
const SHORT: Record<string, string> = {
  CD: "DR Congo",
  CF: "Central African Rep.",
  GB: "United Kingdom",
  KP: "North Korea",
  KR: "South Korea",
  LA: "Laos",
  MK: "North Macedonia",
  PS: "Palestine",
  SY: "Syria",
  TZ: "Tanzania",
  VE: "Venezuela",
  VN: "Vietnam",
};

/** A country's name in the home page's compact lists (the hero card, the duty-station strip, the phones' module): one name in all of them. */
export function compactCountryName(code: string, name: string): string {
  return SHORT[code.toUpperCase()] ?? name;
}

/**
 * Wide screens, beside the home search: "Where the jobs are now", the eight countries with the most open
 * vacancies right now, each a link to its page, and a link to every location. Live numbers, so every flag
 * on it has a reason to be there (it replaced a decorative grid of thirty flags, December 2026).
 */
export function HeroCountries({ countries, className = "" }: { countries: Country[]; className?: string }) {
  const top = [...countries].sort((a, b) => b.count - a.count).slice(0, 8);
  if (top.length < 4) return null;
  return (
    <section aria-labelledby="where-now-h" className={`flex min-w-0 flex-col rounded-2xl bg-paper px-5 pb-3 pt-4 text-ink shadow-[0_14px_34px_rgba(4,32,84,0.28)] ${className}`}>
      <h2 id="where-now-h" className="h2-sub text-ink">Where the jobs are now</h2>
      <ul className="mt-2 flex-1 divide-y divide-rule border-t border-rule">
        {top.map((c) => (
          <li key={c.slug}>
            <Link prefetch={false} href={`/locations/${c.slug}`} className="group flex min-h-11 items-center gap-3 py-2 text-ink">
              <Flag code={c.code} className="!h-6 !w-8 object-cover" />
              <span title={c.name} className="min-w-0 flex-1 truncate font-medium group-hover:text-accent">{compactCountryName(c.code, c.name)}</span>
              <span className="rounded-full bg-tint px-2.5 py-0.5 text-sm font-semibold tabular-nums text-accent">
                {c.count.toLocaleString("en-US")}
                <span className="sr-only"> open {c.count === 1 ? "vacancy" : "vacancies"}</span>
              </span>
              <svg viewBox="0 0 16 16" aria-hidden="true" className="h-4 w-4 shrink-0 text-slate group-hover:text-accent">
                <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/locations" className="mt-2 inline-block py-1 text-sm font-semibold text-accent underline-offset-4 hover:underline">
        See all {countries.length} countries
      </Link>
    </section>
  );
}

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
