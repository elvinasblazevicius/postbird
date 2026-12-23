/** The letters for an employer without a logo: its short name of one word ("WHO", "Frontex"), or the first letters of its name's words. */
export function orgInitials(name: string | null, short: string | null): string {
  const s = (short ?? "").trim();
  if (s && s.length <= 8 && !/\s/.test(s)) return s;
  const words = (name ?? "").replace(/\([^)]*\)/g, " ").split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(?:the|of|for|and|de|des|du|la|le|et|von|der|und)$/i.test(w));
  return words.slice(0, 3).map((w) => w[0]).join("").toUpperCase();
}

/** Each length fills most of the tile (46px inside on phones, 70px above) without touching its edges. */
const letterSize = (n: number) =>
  n > 6 ? "text-[0.5rem] sm:text-[0.72rem] sm:leading-none" : n > 4 ? "text-[0.65rem] sm:text-base sm:leading-none" : n > 3 ? "text-xs sm:text-lg sm:leading-none" : "text-sm sm:text-xl sm:leading-none";

/** A two-word short name in two lines ("UN / Women"), when both words fit the tile. */
const twoLines = (short: string | null) => { const w = (short ?? "").trim().split(/[\s-]+/); return w.length === 2 && w.every((x) => x.length <= 6) ? w : null; };

/**
 * An employer's logo in a fixed white tile: its own site's logo, stored by the import and served by this site
 * (src/lib/feeds/logos.ts), so visitors' browsers contact nobody else. Without one, its initials in the same tile, so
 * every card lines up. Decorative: the employer's name is always written beside it.
 */
export function OrgLogo({ logo, name, short, className = "" }: { logo: string | null; name: string | null; short: string | null; className?: string }) {
  const initials = orgInitials(name, short);
  const lines = twoLines(short);
  return (
    <span aria-hidden="true" className={`relative grid aspect-square w-full place-items-center self-start overflow-hidden rounded-lg border border-rule bg-white ${className}`}>
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/org-logo/${logo}`} alt="" width={72} height={72} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-contain p-1 sm:p-1.5" />
      ) : lines ? (
        <span className="grid justify-items-center gap-0.5 font-sans text-[0.68rem] font-bold leading-none tracking-tight text-accent sm:text-sm sm:leading-none"><span>{lines[0]}</span><span>{lines[1]}</span></span>
      ) : initials ? (
        <span className={`font-sans font-bold leading-none tracking-tight text-accent ${letterSize(initials.length)}`}>{initials}</span>
      ) : (
        <svg viewBox="0 0 20 20" className="h-5 w-5 text-slate sm:h-7 sm:w-7"><path d="M3.5 7h13v9.5h-13zM7.5 7V4.5h5V7M3.5 11h13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
      )}
    </span>
  );
}
