import { partnerFor, type Partner } from "@/lib/partners";
import { TrackedLink } from "./tracking";

/**
 * A partner offer that fits this vacancy (src/lib/partners.ts), drawn like the book card: one
 * card, a plain disclosure, a solid button. Hidden in a Premium member's browser.
 */
export function PartnerCard({ job, source, className = "" }: { job: Parameters<Partner["fits"]>[0]; source: string; className?: string }) {
  const p = partnerFor(job);
  if (!p) return null;
  return (
    <aside data-premium-promo="" aria-label={`Partner: ${p.name}`} className={`rounded-xl border border-rule bg-paper p-4 sm:p-5 ${className}`}>
      <p className="font-display text-[1.1rem] font-bold leading-snug text-ink">{p.title}</p>
      <p className="mt-1 text-[0.95rem] text-slate">{p.text}</p>
      {p.offer ? (
        <p className="mt-2 text-[0.95rem] text-ink">
          Code <span className="select-all rounded-md border border-dashed border-field bg-mist px-1.5 py-0.5 font-semibold tracking-wide">{p.offer.code}</span>: {p.offer.text}.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <TrackedLink
          href={p.href}
          event="partner_click"
          source={`${p.id}:${source}`}
          target="_blank"
          rel="sponsored nofollow noopener"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] bg-brand px-4 text-sm font-bold text-white no-underline shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)] hover:bg-accent"
        >
          {p.cta}
          <span className="sr-only"> (opens {p.name} in a new tab)</span>
          <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
        </TrackedLink>
        <p className="text-xs text-slate">Partner link: we may earn a commission. Premium members see no partner offers.</p>
      </div>
    </aside>
  );
}
