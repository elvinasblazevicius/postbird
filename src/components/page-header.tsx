import Link from "next/link";
import { absoluteUrl, jsonLd } from "@/lib/site";
import { BackToListLink } from "./list-return";

export type Crumb = { href: string; label: string };

/**
 * The trail of links above a page title. On phones it is one link back (`back`, or the page above
 * this one: "← Jobs"), so a long trail never wraps over several lines; from the sm breakpoint the whole trail.
 */
export function Breadcrumbs({ items, dark = false, back, light = false, backToList = false }: { items: Crumb[]; dark?: boolean; back?: Crumb; /** On a bright blue field: stronger white (contrast). */ light?: boolean; /** A vacancy page: the phone's back link returns to the list it was opened from (src/lib/list-return.ts), else `back`. */ backToList?: boolean }) {
  const ld = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.label, item: absoluteUrl(c.href) })),
  };
  const up = back ?? (items.length > 1 ? items[items.length - 2] : null);
  const linkCls = dark ? "hover:text-white hover:underline" : "hover:text-ink hover:underline";
  return (
    <>
      <nav aria-label="Breadcrumb" className={`text-sm ${dark ? (light ? "text-white/90" : "text-white/70") : "text-slate"}`}>
        {up ? (
          <p className="sm:hidden">
            {backToList ? (
              <BackToListLink className={`inline-flex items-center gap-1 py-1 ${linkCls}`} />
            ) : (
              <Link href={up.href} className={`inline-flex items-center gap-1 py-1 ${linkCls}`}>
                <span aria-hidden="true">←</span> {up.label}
              </Link>
            )}
          </p>
        ) : null}
        <ol className={`flex-wrap items-center gap-1.5 ${up ? "hidden sm:flex" : "flex"}`}>
          {items.map((c, i) => (
            <li key={c.href} className="flex items-center gap-1.5">
              {i > 0 ? <span aria-hidden="true">/</span> : null}
              {i === items.length - 1 ? (
                <span aria-current="page" className={dark ? "text-white" : "text-ink"}>{c.label}</span>
              ) : (
                <Link href={c.href} className={linkCls}>{c.label}</Link>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
    </>
  );
}

/**
 * Quiet header band at the top of inner pages. `badge` is an optional logo or flag beside the title.
 * `compact`: on phones a smaller title and no intro, so results start near the top (search pages).
 * The heading always starts at the wide page's left edge (the logo's), whatever the page below it: a
 * text page's body (.wrap-text) starts there too. `width` is no longer used (kept so callers still compile).
 * `note`: a small line under the intro (e.g. non-affiliation).
 * `subline`: a short line right under the title (an organization page's "Open vacancies").
 * `tone="blue"`: the home page's deep brand-blue field (.hero-blue) with white text, for the pages that
 * sell the plan (the free trial page), so they look like the home page rather than an inner page.
 * `art`: decoration beside the text on wide screens only (the home page's flag ribbon), never on phones.
 */
export function PageHeader({ title, subline, intro, crumbs, badge, compact = false, note, tone = "light", art, children }: { title: string; subline?: string; intro?: React.ReactNode; crumbs?: Crumb[]; badge?: React.ReactNode; compact?: boolean; width?: string; note?: React.ReactNode; tone?: "light" | "blue"; art?: React.ReactNode; children?: React.ReactNode }) {
  const blue = tone === "blue";
  const soft = blue ? "text-white/90" : "text-slate";
  return (
    <header className={blue ? "hero-blue overflow-hidden border-b border-[#0a4fa8] text-white" : "brand-band"}>
      <div className={`wrap relative ${compact ? "pb-4 pt-4 sm:pb-9 sm:pt-7" : "pb-9 pt-7"} ${blue ? "sm:pb-12" : ""}`}>
        {art ? <div className="absolute inset-y-0 right-8 hidden w-[34%] items-center justify-end xl:flex"><div className="origin-right scale-[0.8]">{art}</div></div> : null}
        {crumbs ? <div className={compact ? "hidden sm:block" : undefined}><Breadcrumbs items={crumbs} dark={blue} light={blue} /></div> : null}
        <div className={`flex items-center gap-4 ${compact ? "sm:mt-4" : "mt-4"}`}>
          {badge}
          <div className="min-w-0">
            <h1 className={`${blue ? "text-white" : "text-ink"} ${compact ? "h1-compact" : ""}`}>{title}</h1>
            {subline ? <p className={`mt-1 text-[1.05rem] font-medium ${soft}`}>{subline}</p> : null}
          </div>
        </div>
        {intro ? <div className={`measure mt-3 text-[1.05rem] leading-relaxed ${blue ? "text-white" : "text-slate"} ${compact ? "hidden sm:block" : ""}`}>{intro}</div> : null}
        {/* Compact (results pages): on phones the results come first; the note is in the footer of every page too. */}
        {note ? <p className={`measure text-sm ${soft} ${compact ? "hidden sm:mt-3 sm:block" : "mt-3"}`}>{note}</p> : null}
        {children}
      </div>
    </header>
  );
}
