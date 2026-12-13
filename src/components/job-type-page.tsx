import type { Metadata } from "next";
import Link from "next/link";
import { JobsBrowser } from "@/components/jobs-browser";
import { PageHeader } from "@/components/page-header";
import { filteredFacets, parseFilters } from "@/lib/jobs";
import { JOB_TYPE_PAGES, jobTypePage, withoutEmptyingFilter } from "@/lib/job-type-pages";
import { countFor, landingMetadata } from "@/lib/landing";
import { postingProfile } from "@/lib/org-profile";

type SP = Promise<Record<string, string | string[] | undefined>>;

/** Hides the filter panel's checkbox of that name (written out in full so the stylesheet includes each rule). */
const HIDE_OPTION = {
  hideintern: "[&_label:has(input[name=hideintern])]:hidden",
  hideconsult: "[&_label:has(input[name=hideconsult])]:hidden",
  hidevol: "[&_label:has(input[name=hidevol])]:hidden",
} as const;

/** Metadata for a kind-of-post page (/internships…); kept out of search indexes while it has too few (or no) vacancies. */
export async function jobTypeMetadata(path: string, searchParams: SP): Promise<Metadata> {
  const page = jobTypePage(path);
  const count = await countFor({ type: page.types }, false);
  return landingMetadata({
    title: page.metaTitle,
    description: `${count === 1 ? `1 open ${page.noun[0]}` : `${count} open ${page.noun[1]}`} at UN agencies and other international organizations, with locations, closing dates and links to each employer's own website.`,
    path: page.path,
    count,
    filters: withoutEmptyingFilter(page, parseFilters(await searchParams)),
    noindex: count === 0,
  });
}

export async function JobTypeListing({ path, searchParams }: { path: string; searchParams: SP }) {
  const page = jobTypePage(path);
  // Without the contract type (the page's own) and the "Hide …" filter that would empty the page.
  const filters = withoutEmptyingFilter(page, parseFilters(await searchParams));
  // The largest fields among these vacancies right now, from the open listings (nothing when the counts can't be read).
  const [fields, open] = await Promise.all([
    filteredFacets({ type: page.types }).then((f) => postingProfile({ categories: f.categories, types: [], grades: [] })).catch(() => null),
    countFor({ type: page.types }).catch(() => null),
  ]);
  const empty = open === 0;
  const others = JOB_TYPE_PAGES.filter((p) => p.path !== page.path);
  const intro = fields ? `${page.intro} ${fields}` : page.intro;
  return (
    <>
      <PageHeader
        title={page.title}
        crumbs={[{ href: "/", label: "Home" }, { href: "/jobs", label: "Jobs" }, { href: page.path, label: page.title }]}
        intro={intro}
        // On phones the vacancies come first: the intro is under them there (below).
        compact
      />
      {/* The filter panel's "Hide internships" (or consultancies, volunteer posts) would empty this page: not offered here. */}
      <div className={`mx-auto max-w-[78rem] px-4 py-8 sm:px-6 ${page.emptiedBy ? HIDE_OPTION[page.emptiedBy] : ""}`}>
        <JobsBrowser
          filters={filters}
          fixed={{ type: page.types }}
          base={page.path}
          alertNoun={empty ? undefined : page.alertNoun}
          emptyTitle={empty ? `We don't list any ${page.emptyName} right now.` : undefined}
          generalAlert={empty}
        />
        <p className="mt-10 text-[0.95rem] leading-relaxed text-slate sm:hidden">{intro}</p>
        <nav aria-labelledby="related-heading" className="mt-12 border-t border-rule pt-6">
          <h2 id="related-heading" className="text-[1.2rem] font-semibold leading-tight text-ink">Related pages</h2>
          <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[0.95rem]">
            {page.guides.map((g) => (
              <li key={g.href}><Link href={g.href} className="inline-flex min-h-11 items-center font-medium text-accent underline-offset-2 hover:underline sm:min-h-0">Guide: {g.label}</Link></li>
            ))}
            {others.map((p) => (
              <li key={p.path}><Link href={p.path} className="inline-flex min-h-11 items-center font-medium text-accent underline-offset-2 hover:underline sm:min-h-0">{p.label}</Link></li>
            ))}
            <li><Link href="/remote-jobs" className="inline-flex min-h-11 items-center font-medium text-accent underline-offset-2 hover:underline sm:min-h-0">Remote and home-based jobs</Link></li>
          </ul>
        </nav>
      </div>
    </>
  );
}
