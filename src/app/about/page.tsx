import type { Metadata } from "next";
import { sharedTitle, shareMetadata } from "@/lib/share-metadata";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { ORG_TYPES } from "@/config/regions";
import { COVERAGE_CAVEAT } from "@/lib/coverage";
import { organizationFacets } from "@/lib/jobs";
import { importHistory, importIntervalPhrase, sourcesStatement } from "@/lib/landing";
import { siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

const TITLE = "How it works and where our listings come from";
const DESCRIPTION = `How ${siteConfig.name} finds international vacancies, what we show, and how to apply.`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/about" },
  ...shareMetadata(sharedTitle(TITLE), DESCRIPTION),
};

/** Organizations with open vacancies now, by type (names only), for "Organizations we cover". */
async function coveredOrganizations() {
  const orgs = await organizationFacets(500, false).catch(() => []);
  const groups = [...ORG_TYPES.map((t) => ({ name: t.name, type: t.type as string | null })), { name: "Other employers", type: null }]
    .map((g) => ({
      name: g.name,
      orgs: orgs
        .filter((o) => (g.type ? o.org_type === g.type : !ORG_TYPES.some((t) => t.type === o.org_type)))
        .map((o) => ({ slug: o.slug, name: o.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((g) => g.orgs.length);
  return groups;
}

export default async function AboutPage() {
  // How often the sources are read, from the import history (the same statement as on /sources).
  const [covered, runs] = await Promise.all([coveredOrganizations(), importHistory().then((h) => h.week).catch(() => 0)]);
  return (
    <>
      <PageHeader title="How it works" crumbs={[{ href: "/", label: "Home" }, { href: "/about", label: "How it works" }]} />
      <div className="wrap-text space-y-10 py-12 text-[1.05rem] leading-relaxed text-ink">
        <section>
          <h2>Where the vacancies come from</h2>
          <p className="mt-3">
            {sourcesStatement(importIntervalPhrase(runs))} New openings are added automatically, each one is linked to the
            employer&apos;s own website, and vacancies are hidden once their published closing date has passed.
          </p>
          <p className="mt-3">{COVERAGE_CAVEAT}</p>
          <p className="mt-3">
            <Link href="/sources" className="font-medium text-accent underline underline-offset-2">Sources and coverage</Link>: how many vacancies and organizations are listed now, and when the sources were last checked.
          </p>
        </section>
        <section>
          <h2>What we show</h2>
          <p className="mt-3">
            For each vacancy we show the details the source publishes: title, organization, location, dates and the employer&apos;s own description where we can read it, else a summary.
            Details a posting doesn&apos;t give are left out, never guessed; the employer&apos;s page may still have them. Categories are assigned from the job title.
          </p>
          <p className="mt-3">
            The same vacancy often appears on several websites. We combine those copies into a single listing that links to the employer&apos;s own website. Listings without a link to the employer aren&apos;t shown.
          </p>
        </section>
        <section>
          <h2>How to apply</h2>
          <p className="mt-3">
            Every listing has a button (<strong>Apply</strong>, or <strong>Careers site</strong>) that opens the employer&apos;s own website or application system: the vacancy itself, the employer&apos;s application form, or its careers page when that is all the posting links to. Applications go directly to the employer.
            We never accept applications, and genuine international organizations don&apos;t charge fees at any stage of recruitment. Treat any request for payment to apply for a job, or to be offered one, as a scam. The only thing we charge for is the optional {siteConfig.premium.name} plan (daily alerts, CV matching and deadline reminders); applying is always free.
          </p>
        </section>
        {covered.length ? (
          <section id="organizations" aria-labelledby="covered-heading" className="scroll-mt-24">
            <h2 id="covered-heading">Organizations we cover</h2>
            <p className="mt-3">Organizations with open vacancies on {siteConfig.name} right now. The list changes as vacancies open and close.</p>
            <div className="mt-4 space-y-5">
              {covered.map((g) => (
                <div key={g.name}>
                  <h3 className="text-base font-semibold text-ink">{g.name}</h3>
                  {/* Chips, tall enough to tap on a phone (a comma-separated line of links was 19px high). */}
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {g.orgs.map((o) => (
                      <li key={o.slug} className="max-w-full">
                        <Link href={`/organizations/${o.slug}`} className="inline-flex min-h-11 max-w-full items-center rounded-full border border-rule bg-paper px-3.5 py-1.5 text-[0.95rem] leading-snug text-accent no-underline hover:border-accent hover:bg-tint sm:min-h-9">{o.name}</Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ) : null}
        <section>
          <h2>Independence</h2>
          <p className="mt-3">{siteConfig.disclaimer}</p>
          <p className="mt-3">
            {siteConfig.name} is built and run by {siteConfig.operator.name}, a small independent {siteConfig.operator.legalForm.replace(/^an? /, "")}. Postal address:{" "}
            {siteConfig.operator.address}.
          </p>
          <p className="mt-3">
            Spotted a mistake or a listing that shouldn&apos;t be here?{" "}
            {siteConfig.contactEmail ? <a href={`mailto:${siteConfig.contactEmail}`} className="text-accent underline">Email us at {siteConfig.contactEmail}</a> : "Let us know"} and we&apos;ll fix or remove it.
          </p>
        </section>
        <p><Link href="/jobs" className="font-medium text-accent hover:underline">Browse open vacancies</Link></p>
      </div>
    </>
  );
}
