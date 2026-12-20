import { partnerById, partnerFor, type PartnerJob } from "@/lib/partners";
import { CopyCode } from "./copy-code";
import { TrackedLink } from "./tracking";

/**
 * A partner offer that fits this vacancy (src/lib/partners.ts), as a slim banner: icon, two short
 * lines, the code, a solid button, and a plain disclosure. Hidden in a Premium member's browser.
 */
export function PartnerCard({ job, source, className = "" }: { job: PartnerJob; source: string; className?: string }) {
  const p = partnerFor(job);
  if (!p) return null;
  const { title, text } = p.copy(job);
  if (p.banner) {
    // The partner's own banner, unchanged, as the link: one line of our context above it, the disclosure below.
    const b = p.banner;
    return (
      <aside data-premium-promo="" aria-label={`Partner: ${p.name}`} className={`rounded-xl border border-sky-rule bg-sky-wash px-4 py-3.5 ${className}`}>
        <p className="leading-snug text-ink"><span className="font-bold">{title}</span> <span className="text-slate">{text}</span></p>
        <TrackedLink
          href={p.href}
          event="partner_click"
          source={`${p.id}:${source}`}
          target="_blank"
          rel="sponsored nofollow noopener"
          className="mt-3 block"
        >
          <picture>
            <source media="(min-width: 640px)" srcSet={b.wide} width={b.wideSize[0]} height={b.wideSize[1]} />
            <img src={b.narrow} width={b.narrowSize[0]} height={b.narrowSize[1]} alt={b.alt} loading="lazy" decoding="async" className="block h-auto w-full" />
          </picture>
          <span className="sr-only"> (opens {p.name} in a new tab)</span>
        </TrackedLink>
        <p className="mt-2 text-xs text-slate">{p.name} partner link: we may earn a commission.</p>
      </aside>
    );
  }
  return (
    <aside data-premium-promo="" aria-label={`Partner: ${p.name}`} className={`relative overflow-hidden rounded-xl border border-sky-rule bg-sky-wash bg-[linear-gradient(105deg,var(--sky-wash)_35%,#a9d8fb)] px-4 py-3.5 ${className}`}>
      {/* The site's own dotted world map (white dots) behind the right side: draws the eye, says "abroad". */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/world-dots.svg" alt="" aria-hidden="true" className="world-dots -right-24 -top-6 h-[calc(100%+3rem)] w-auto opacity-90" />
      <div className="relative flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-[999_1_16rem] items-start gap-3">
          {p.mark ? (
            <span aria-hidden="true" className="mt-0.5 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-paper" style={p.markBg ? { background: p.markBg } : undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.mark} alt="" width={40} height={78} loading="lazy" decoding="async" className="h-7 w-auto" />
            </span>
          ) : (
          <span aria-hidden="true" className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-paper text-brand">
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
              {p.icon === "exchange" ? (
                // Two arrows passing each other: money changing currency.
                <><path d="M4 7h11.5M12.5 4l3 3-3 3" /><path d="M16 13H4.5M7.5 10l-3 3 3 3" /></>
              ) : (
                <><path d="M10 2.8 4 5v4.6c0 3.6 2.6 6.3 6 7.6 3.4-1.3 6-4 6-7.6V5z" /><path d="M10 7.2v5.2M7.4 9.8h5.2" /></>
              )}
            </svg>
          </span>
          )}
          <div className="min-w-0">
            <p className="font-bold leading-snug text-ink">{title}</p>
            <p className="text-sm text-slate">{text}</p>
            {p.offer ? (
              <p className="mt-1 text-sm text-ink">
                Code <CopyCode code={p.offer.code} />: {p.offer.text}
              </p>
            ) : null}
            {p.offer ? (
              <details className="mt-1 text-sm">
                <summary className="cursor-pointer text-accent underline underline-offset-2">How to use the code</summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate">
                  {p.offer.how.map((h) => <li key={h}>{h}</li>)}
                </ul>
              </details>
            ) : null}
          </div>
        </div>
        <TrackedLink
          href={p.href}
          event="partner_click"
          source={`${p.id}:${source}`}
          target="_blank"
          rel="sponsored nofollow noopener"
          className="btn btn-primary flex-[1_0_auto] whitespace-nowrap"
        >
          {p.cta}
          <span className="sr-only"> at {p.name} (opens in a new tab)</span>
          <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
        </TrackedLink>
      </div>
      <p className="relative mt-2 text-xs text-slate">{p.name} partner link: we may earn a commission.</p>
    </aside>
  );
}

/**
 * The same offer as one short row inside search results, styled like the EPSO book row: the partner's logo tile (or the
 * icon), its two lines, an outline button and the disclosure. Hidden in a Premium member's browser.
 */
export function PartnerRow({ job, source, partnerId }: { job: PartnerJob; source: string; /** Which partner (JobList picks one that fits this vacancy). */ partnerId: string }) {
  const p = partnerById(partnerId);
  if (!p || !p.fits(job)) return null;
  const { title, text } = p.copy(job, true);
  const link = (extra: string) => (
    <TrackedLink href={p.href} event="partner_click" source={`${p.id}:${source}`} target="_blank" rel="sponsored nofollow noopener" className={`btn btn-outline ${extra}`}>
      {p.cta}
      <span className="sr-only"> (opens {p.name} in a new tab)</span>
      <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
    </TrackedLink>
  );
  return (
    <aside data-premium-promo="" aria-label={`Partner: ${p.name}`} className="flex items-center gap-4 rounded-xl border border-dashed border-sky-rule bg-sky-wash/60 px-4 py-3">
      {p.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.logo} alt={p.name} width={56} height={56} loading="lazy" decoding="async" className="h-14 w-14 shrink-0 self-start sm:self-center" />
      ) : p.mark ? (
        // The name is in the text and the label already, so the mark is decoration for screen readers.
        <span aria-hidden="true" className="grid h-14 w-14 shrink-0 place-items-center self-start rounded-full bg-paper sm:self-center" style={p.markBg ? { background: p.markBg } : undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.mark} alt="" width={40} height={78} loading="lazy" decoding="async" className="h-9 w-auto" />
        </span>
      ) : (
        <span className="grid h-14 w-14 shrink-0 place-items-center self-start rounded-full bg-paper text-accent sm:self-center" aria-hidden="true">
          <svg viewBox="0 0 20 20" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
            <path d="M10 2.8 4 5v4.6c0 3.6 2.6 6.3 6 7.6 3.4-1.3 6-4 6-7.6V5z" /><path d="M10 7.2v5.2M7.4 9.8h5.2" />
          </svg>
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="mt-0.5 text-sm text-tint-ink">{text}</p>
        <p className="mt-1 text-xs text-slate">{p.name} partner link: we may earn a commission.</p>
        {/* Phones: the button under the text (no room beside it). */}
        {link("mt-2.5 sm:hidden")}
      </div>
      {link("hidden shrink-0 whitespace-nowrap sm:inline-flex")}
    </aside>
  );
}
