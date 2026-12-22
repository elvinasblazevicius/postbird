/** Up to four letters for an employer without a logo: its short name ("WHO"), or the first letters of its name's words. */
export function orgInitials(name: string | null, short: string | null): string {
  const s = (short ?? "").trim();
  if (s && s.length <= 5 && !/\s/.test(s)) return s;
  const words = (name ?? "").replace(/\([^)]*\)/g, " ").split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(?:the|of|for|and|de|des|du|la|le|et|von|der|und)$/i.test(w));
  return words.slice(0, 3).map((w) => w[0]).join("").toUpperCase();
}

/**
 * An employer's logo in a fixed white tile: its own website's icon, stored by the import and served by this site
 * (src/lib/feeds/logos.ts), so visitors' browsers contact nobody else. Without one, its initials in the same tile, so
 * every card lines up. Decorative: the employer's name is always written beside it.
 */
export function OrgLogo({ logo, name, short, className = "" }: { logo: string | null; name: string | null; short: string | null; className?: string }) {
  const initials = orgInitials(name, short);
  return (
    <span aria-hidden="true" className={`grid aspect-square w-full place-items-center self-start overflow-hidden rounded-lg border border-rule bg-white ${className}`}>
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/org-logo/${logo}`} alt="" width={48} height={48} loading="lazy" decoding="async" className="h-full w-full object-contain p-1.5" />
      ) : initials ? (
        <span className={`font-sans font-bold leading-none tracking-tight text-accent ${initials.length > 4 ? "text-[0.6rem]" : initials.length > 3 ? "text-[0.68rem]" : "text-xs sm:text-sm"}`}>{initials}</span>
      ) : (
        <svg viewBox="0 0 20 20" className="h-5 w-5 text-slate"><path d="M3.5 7h13v9.5h-13zM7.5 7V4.5h5V7M3.5 11h13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
      )}
    </span>
  );
}
