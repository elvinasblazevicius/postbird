import siteConfig from "@site-config";
import { TrackedLink } from "./tracking";

/**
 * The owner's EPSO workbook, shown only where it is relevant: the EU jobs page, EU institution
 * organization pages and job pages of EU institutions. The button goes through /api/book/epso,
 * which sends each visitor to the book on the Amazon store for their country.
 * The disclosure is required: it is our own product, not an independent recommendation.
 */
export const EPSO_BOOK = {
  title: "Reasoning Tests Workbook for EPSO Exams",
  author: "Concours Prep",
  asin: "B0HP6MWFDB",
  href: "/api/book/epso",
  cover: "/books/epso-reasoning-tests.jpg",
  blurb: "400+ practice questions in verbal, numerical and abstract reasoning and situational judgement, with 3 timed mock exams and worked solutions.",
};

export function isEuInstitution(orgType: string | null | undefined) {
  return orgType === "EU institution";
}

export function EpsoBook({ className = "", source, compact = false }: { className?: string; source: string; compact?: boolean }) {
  if (compact) {
    // In a list of vacancies, right after an EU institution's: one short row, plainly marked as our own book.
    return (
      <aside aria-label="EPSO test preparation" className={`flex items-center gap-4 rounded-xl border border-dashed border-sky-rule bg-sky-wash/60 px-4 py-3 ${className}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={EPSO_BOOK.cover} alt="" width={64} height={102} className="h-[90px] w-14 shrink-0 rounded sm:h-[102px] sm:w-16 shadow-[0_2px_8px_rgba(11,31,58,0.18)]" loading="lazy" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Applying to the EU institutions? Practise for the EPSO tests.</p>
          <p className="mt-0.5 text-sm text-tint-ink">{EPSO_BOOK.title}: 400+ questions, 3 timed mock exams.</p>
          <p className="mt-1 text-xs text-slate">Our own book, published by {siteConfig.operator.name}. Not affiliated with EPSO.</p>
          {/* Phones: the button under the text (no room beside it). */}
          <TrackedLink href={EPSO_BOOK.href} event="book_click" source={source} target="_blank" rel="sponsored nofollow noopener" className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 px-4 text-sm rounded-[10px] bg-brand font-bold text-white no-underline shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)] hover:bg-accent sm:hidden">
            Get it on Amazon
            <span className="sr-only"> (opens Amazon in a new tab)</span>
            <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
          </TrackedLink>
        </div>
        <TrackedLink
          href={EPSO_BOOK.href}
          event="book_click"
          source={source}
          target="_blank"
          rel="sponsored nofollow noopener"
          className="hidden min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap px-4 text-sm rounded-[10px] bg-brand font-bold text-white no-underline shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)] hover:bg-accent sm:inline-flex"
        >
          Get it on Amazon
          <span className="sr-only"> (opens Amazon in a new tab)</span>
          <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
        </TrackedLink>
      </aside>
    );
  }
  return (
    <aside aria-label="EPSO test preparation" className={`flex flex-wrap items-center gap-x-5 gap-y-4 rounded-xl border border-rule bg-paper p-4 sm:p-5 ${className}`}>
      {/* Phones: cover beside the title, the description under both. Wider screens: cover on the left of everything. */}
      <div className="grid min-w-0 flex-[999_1_22rem] grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 sm:grid-rows-[auto_1fr] sm:gap-x-5 sm:gap-y-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={EPSO_BOOK.cover} alt="" width={120} height={192} className="h-[154px] w-24 shrink-0 rounded-md shadow-[0_2px_10px_rgba(11,31,58,0.18)] sm:row-span-2 sm:h-48 sm:w-[120px]" loading="lazy" />
        <div className="min-w-0 self-center sm:self-start">
          <p className="text-sm font-semibold text-tint-ink">Preparing for EPSO tests?</p>
          <p className="mt-0.5 text-[1.1rem] font-bold leading-snug text-ink">{EPSO_BOOK.title}</p>
        </div>
        <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-2">
          <p className="text-sm leading-relaxed text-tint-ink">{EPSO_BOOK.blurb}</p>
          <p className="mt-2 text-xs leading-snug text-slate">
            Our own book, by {EPSO_BOOK.author}, published by {siteConfig.operator.name}, which runs {siteConfig.name}. We earn from each sale. Not affiliated with or endorsed by EPSO or the EU institutions.
          </p>
        </div>
      </div>
      <TrackedLink
        href={EPSO_BOOK.href}
        event="book_click"
        source={source}
        target="_blank"
        rel="sponsored nofollow noopener"
        className="inline-flex min-h-11 flex-[1_0_auto] items-center justify-center gap-1.5 whitespace-nowrap px-5 text-[0.95rem] rounded-[10px] bg-brand font-bold text-white no-underline shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)] hover:bg-accent"
      >
        Get it on Amazon
        <span className="sr-only"> (opens Amazon in a new tab)</span>
        <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
      </TrackedLink>
    </aside>
  );
}
