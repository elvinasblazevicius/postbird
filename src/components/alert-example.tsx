import siteConfig from "@site-config";
import { filtersFromQuery, searchJobs, type JobListItem } from "@/lib/jobs";
import { describeSearch } from "@/lib/saved-searches";
import { isLocalOnly } from "@/lib/grades";
import { absoluteUrl, categoryName } from "@/lib/site";
import { exampleEmail } from "@/lib/example-email";

/** A count in a subject line, capped so it stays short: "26", "999+". */
export function cappedCount(n: number): string {
  return n > 999 ? "999+" : n.toLocaleString("en-US");
}

/** Vacancies the example lists for its search (the rest are behind "See all"); a short list keeps the phone screen readable. */
const EXAMPLE_ROWS = 3;
/** Vacancies in the example's CV section (daily only). */
const CV_ROWS = 2;

/**
 * The rows for the example: for a keyword search in its best-match order, otherwise international
 * graded posts first (a showcase, not every new vacancy). Rows with an employer and a clean title.
 */
function pickRows(jobs: JobListItem[], keepOrder: boolean, max: number): JobListItem[] {
  const clean = jobs.filter((j) => !looksGarbled(j.title) && j.org_name);
  if (keepOrder) return clean.slice(0, max);
  const graded = clean.filter((j) => j.grade && !isLocalOnly(j));
  return [...graded, ...clean.filter((j) => !graded.includes(j))].slice(0, max);
}

/** Titles whose source left placeholders empty ("(NO-)", "( days)", a lone "#"): not shown in the example. */
export function looksGarbled(title: string): boolean {
  return /\(\s*\)|\([A-Z]{1,4}-\)|\(\s*days?\)|(^|[\s,])#(?=[\s,]|$)|,\s*,/.test(title);
}

/** "+12 more", "999+ more". */
export function moreLabel(n: number): string {
  return n > 999 ? "999+ more" : `+${n.toLocaleString("en-US")} more`;
}

/** Professional posts only (no internships or unpaid roles), so the sample shows the kind of job people come for. */
const showcase = (j: JobListItem) => j.job_type !== "Internship" && j.job_type !== "Volunteer" && !/\b(intern(ship)?|unpaid|trainee)\b/i.test(j.title);

/** What each part of the email does, beside the phone. Colours as in the email: the closing-date labels, the CV fit, the brand. */
const NOTES = {
  closing: { dot: "bg-[#e8a825]", title: "Closing dates at a glance", text: "Red when a vacancy closes today or tomorrow, amber within a week." },
  cv: { dot: "bg-[#0a7a55]", title: "Best fits for your CV", text: "AI checks each vacancy's requirements against your CV and shows what you meet and what's missing." },
  monday: { dot: "bg-[#0a7a55]", title: "Every Monday, free", text: "The past week's new vacancies for your search, and no email when there's nothing new." },
  apply: { dot: "bg-[#0b63ce]", title: "Apply on the employer's site", text: "Every vacancy links to the employer's own page. We never take applications or charge application fees." },
};

/**
 * "What an alert looks like": the real alert email (alertEmail / weeklyEmail in
 * src/lib/email-templates.ts, see src/lib/example-email.ts) filled with current listings, on a phone
 * screen. `kind` "weekly" shows the free weekly email. `variant` "phone": the phone alone with a one-line
 * caption (the Pricing page's top band); "full": heading, and notes beside the phone; "side": heading, the
 * phone, and the notes under it, for a narrow column (the trial page).
 */
export async function AlertExample({ heading = "What an alert looks like", kind = "daily", search, variant = "full" }: { heading?: string; kind?: "daily" | "weekly"; search?: string | null; variant?: "full" | "phone" | "side" }) {
  // Weekly: the open listings posted in the past 7 days (as the weekly email). Daily: a search that leaves out local-only
  // posts (the hidelocal filter, the SQL rule), with what was posted in the past day, or the past week on a quiet day.
  // Demo listings never count. With `search` (the visitor's own), the example follows it.
  let own = search ? filtersFromQuery(search) : null;
  const pick = (posted: "1" | "7") =>
    // With keywords, best match first (titles holding the words before texts that only mention them), as the real email lists them.
    searchJobs({ ...(own ?? {}), posted, sort: own?.q ? "relevance" : "newest", page: undefined, hidelocal: own ? own.hidelocal || undefined : kind === "daily" || undefined, excludeDemo: true }, 30).catch(() => ({ items: [] as JobListItem[], total: 0 }));
  let first = await pick(kind === "daily" ? "1" : "7");
  // A quiet day: the daily example is built from the past week instead, and says so.
  let pastWeek = kind === "daily" && first.total < EXAMPLE_ROWS;
  let all = pastWeek ? await pick("7") : first;
  // Nothing new for the visitor's own search: the example is built without it, and says so (never "matches your search").
  const ownEmpty = Boolean(own) && all.items.length === 0;
  if (ownEmpty) {
    own = null;
    first = await pick(kind === "daily" ? "1" : "7");
    pastWeek = kind === "daily" && first.total < EXAMPLE_ROWS;
    all = pastWeek ? await pick("7") : first;
  }
  const ownLabel = own && all.items.length ? await describeSearch(search!).catch(() => null) : null;
  // Without the visitor's search: shown as one saved search, as a subscriber would set it up: the field
  // of work most of these new listings are in (a handful of matches, not every new vacancy).
  const counts = new Map<string, number>();
  if (!ownLabel) for (const j of all.items) if (j.category && j.category !== "other" && j.category !== "administration" && showcase(j)) counts.set(j.category, (counts.get(j.category) ?? 0) + 1);
  const topCategory = ownLabel ? null : [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const inSearch = topCategory ? all.items.filter((j) => j.category === topCategory && showcase(j)) : all.items;
  const total = topCategory ? inSearch.length : all.total;
  const rows = pickRows(inSearch, Boolean(own?.q), EXAMPLE_ROWS);
  // No listings at all (an empty database): no example rather than a made-up one.
  if (!rows.length) return null;

  const query = ownLabel ? search! : topCategory ? `category=${encodeURIComponent(topCategory)}${kind === "daily" ? "&hidelocal=1" : ""}` : kind === "daily" ? "hidelocal=1" : "";
  const label = ownLabel ?? (topCategory ? categoryName(topCategory) : "All new vacancies");
  // The CV section: other current graded posts (not already in the search section), with a sample CV's fit.
  const listed = new Set(rows.map((j) => j.id));
  const cv = kind === "daily" ? pickRows(all.items.filter((j) => !listed.has(j.id) && showcase(j)), false, CV_ROWS) : [];
  const email = exampleEmail({
    kind,
    group: { label, url: absoluteUrl(`/jobs${query ? `?${query}` : ""}`), jobs: rows, total: Math.max(total, rows.length) },
    cv,
    pastWeek,
    searchLabel: ownLabel || topCategory ? label : "",
  });

  const caption = [
    pastWeek ? "built from the past week's listings, as today had few new ones" : kind === "daily" ? "built from today's listings" : "built from this week's listings",
    ownLabel ? "for your search" : topCategory ? `for a sample search (${label})` : null,
    cv.length ? "with a sample CV" : null,
  ].filter(Boolean).join(", ");

  // Phones: a short preview that scrolls with the page (a 540px box inside the page caught the thumb), faded at its
  // foot, and "See the full example" under it opens the whole email (a native disclosure, no JavaScript; globals.css).
  const onDark = variant === "phone";
  const phone = (
    <figure data-example-phone="" className="mx-auto w-full min-w-0 max-w-[340px]">
      {/* A phone's frame (a plain shape, drawn in CSS), the inbox line, then the email itself. */}
      <div className="rounded-[2.2rem] bg-ink p-2 shadow-[0_24px_60px_-20px_rgba(11,31,58,0.55)] ring-1 ring-white/10">
        <div className="overflow-hidden rounded-[1.75rem] bg-paper">
          <div className="border-b border-rule bg-page px-4 pb-2.5 pt-3">
            <div aria-hidden="true" className="mx-auto mb-2.5 h-1.5 w-14 rounded-full bg-ink/15" />
            <p className="text-xs font-semibold text-ink">{siteConfig.name}</p>
            <p className="mt-0.5 truncate text-[0.85rem] font-semibold leading-snug text-ink">{email.subject}</p>
          </div>
          <div className="relative">
          <iframe
            srcDoc={email.html}
            title={`Example email: ${email.subject}`}
            // No scripts; its links may open in this page, only when clicked.
            sandbox="allow-top-navigation-by-user-activation allow-popups allow-popups-to-escape-sandbox"
            loading="lazy"
            className="block h-[540px] w-full border-0 bg-page"
          />
          <div data-example-fade="" aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-paper to-transparent sm:hidden" />
          </div>
        </div>
      </div>
      <details data-example-more="" className="group/exmore mt-2 text-center sm:hidden">
        <summary className={`inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[0.95rem] font-semibold underline-offset-2 hover:underline [&::-webkit-details-marker]:hidden ${onDark ? "text-white" : "text-accent"}`}>
          <span className="group-open/exmore:hidden">See the full example</span>
          <span className="hidden group-open/exmore:inline">Show a shorter preview</span>
          <svg viewBox="0 0 12 12" className="h-3 w-3 transition-transform group-open/exmore:rotate-180" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
        </summary>
      </details>
      <figcaption className={`mt-2 text-center text-xs leading-relaxed sm:mt-3 ${onDark ? "text-white/75" : "text-slate"}`}>
        Example email, {caption}.<span className="max-sm:hidden"> Scroll it to see it all.</span>
      </figcaption>
    </figure>
  );

  if (variant === "phone") return phone;

  const intro = ownEmpty
    ? `Nothing new matches your search ${kind === "daily" ? "in the past week" : "this week"}, so this example is built from other current listings. Your emails follow your own search, and when nothing new matches, we don’t send one.`
    : kind === "daily"
      ? `The real email, built from ${pastWeek ? "this week’s" : "today’s"} listings: new matches for one saved search${cv.length ? ", the vacancies that best fit a sample CV" : ""}, and when each one closes. Every vacancy links to the employer’s own site.`
      : "The real weekly email, filled with this week’s listings.";
  const notes = kind === "daily" ? [NOTES.closing, NOTES.cv, NOTES.apply] : [NOTES.monday, NOTES.closing, NOTES.apply];
  const stale = ownEmpty ? null : (
    // Shown by FollowsLabel (src/components/follows-label.tsx) once the visitor changes the search above; not
    // when the example already says it isn't built from their search.
    <p data-example-stale="" hidden className="mt-1 text-sm text-ink">
      {search ? "This example was built for the search you arrived with. Your emails will follow the search you set above." : topCategory ? "This example uses a sample search. Your emails will follow the search you set above." : "This example shows all new vacancies. Your emails will follow the search you set above."}
    </p>
  );
  const noteList = (small: boolean) => (
    <ul className={small ? "space-y-3" : "space-y-5"}>
      {notes.map((n) => (
        <li key={n.title} className="flex gap-3">
          <span aria-hidden="true" className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${n.dot}`} />
          <span>
            <span className={`block font-semibold text-ink ${small ? "text-[0.95rem]" : ""}`}>{n.title}</span>
            <span className={`block leading-relaxed text-slate ${small ? "text-sm" : "text-[0.95rem]"}`}>{n.text}</span>
          </span>
        </li>
      ))}
    </ul>
  );

  if (variant === "side") {
    return (
      <section aria-labelledby="sample-heading">
        <h2 id="sample-heading" className="h2-sub text-ink">{heading}</h2>
        {ownEmpty ? <p className="mt-1 text-sm text-slate">{intro}</p> : null}
        {stale}
        <div className="mt-4">{phone}</div>
        <div className="mt-6">{noteList(true)}</div>
      </section>
    );
  }

  return (
    <section aria-labelledby="sample-heading">
      <h2 id="sample-heading" className="h2-sub text-ink">{heading}</h2>
      <p className="mt-1 text-sm text-slate">{intro}</p>
      {stale}
      <div className="mt-5 grid items-center gap-8 sm:grid-cols-[minmax(0,340px)_1fr]">
        {phone}
        {noteList(false)}
      </div>
    </section>
  );
}
