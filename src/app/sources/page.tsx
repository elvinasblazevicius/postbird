import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { ORG_TYPES } from "@/config/regions";
import { COVERAGE_CAVEAT } from "@/lib/coverage";
import { coverageNumbers, importIntervalPhrase, sourcesStatement, type CoverageNumbers } from "@/lib/landing";
import { sharedTitle, shareMetadata } from "@/lib/share-metadata";
import { siteConfig } from "@/lib/site";

/**
 * The numbers are read from the database at most once an hour. Built at deploy without the database
 * (as the other cached pages are), the page then shows the explanation without numbers until its
 * first refresh.
 */
export const revalidate = 3600;

const TITLE = "Sources and coverage";
const DESCRIPTION = `Where ${siteConfig.name}'s vacancies come from, which organizations are covered, how many vacancies are listed now and when they were last checked.`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/sources" },
  ...shareMetadata(sharedTitle(TITLE), DESCRIPTION),
};

const DATE_TIME = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const n = (x: number) => x.toLocaleString("en-US");

function Numbers({ c }: { c: CoverageNumbers }) {
  const figures: { label: string; value: string }[] = [
    { label: "Open vacancies listed", value: n(c.vacancies) },
    { label: "Organizations with open vacancies", value: n(c.organizations.length) },
    { label: "Countries with open vacancies", value: n(c.countries) },
  ];
  return (
    <section aria-labelledby="numbers-heading">
      <h2 id="numbers-heading" className="text-2xl font-semibold leading-tight">Coverage right now</h2>
      <dl className="mt-4 grid gap-3 sm:grid-cols-3">
        {figures.map((f) => (
          <div key={f.label} className="rounded-xl border border-rule bg-paper px-4 py-4">
            <dd className="font-display text-[1.9rem] font-bold leading-none tabular-nums text-ink">{f.value}</dd>
            <dt className="mt-1.5 text-sm text-slate">{f.label}</dt>
          </div>
        ))}
      </dl>
      <p className="mt-4">
        {c.lastChecked ? (
          <>
            Sources last checked: <strong><time dateTime={c.lastChecked.toISOString()}>{DATE_TIME.format(c.lastChecked)} UTC</time></strong>.
            {c.checksPastWeek > 1 ? ` We checked them ${n(c.checksPastWeek)} times in the past 7 days.` : ""}
          </>
        ) : (
          "Sources are checked every few hours."
        )}
      </p>
      <p className="mt-1 text-sm text-slate">These figures are counted from our database and refreshed every hour.</p>
    </section>
  );
}

export default async function SourcesPage() {
  const c = await coverageNumbers().catch(() => null);
  const groups = c
    ? [...ORG_TYPES.map((t) => ({ name: t.name, type: t.type as string | null })), { name: "Other employers", type: null }]
        .map((g) => ({
          name: g.name,
          orgs: c.organizations
            .filter((o) => (g.type ? o.org_type === g.type : !ORG_TYPES.some((t) => t.type === o.org_type)))
            .sort((a, b) => a.name.localeCompare(b.name)),
        }))
        .filter((g) => g.orgs.length)
    : [];
  return (
    <>
      <PageHeader
        width="max-w-3xl"
        title="Sources and coverage"
        crumbs={[{ href: "/", label: "Home" }, { href: "/about", label: "How it works" }, { href: "/sources", label: "Sources and coverage" }]}
        intro="Where the vacancies on this site come from, which organizations we cover, and how fresh the listings are."
      />
      <div className="mx-auto max-w-3xl space-y-10 px-4 py-12 text-[1.05rem] leading-relaxed text-ink sm:px-6">
        {c && c.vacancies > 0 ? <Numbers c={c} /> : null}

        <section aria-labelledby="how-heading">
          <h2 id="how-heading" className="text-2xl font-semibold leading-tight">Where the vacancies come from</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5">
            {/* The same statement as on /about (sourcesStatement), with the interval the import history shows. */}
            <li>{sourcesStatement(importIntervalPhrase(c?.checksPastWeek ?? 0))}</li>
            <li>Every listing links to the employer&apos;s own website. You apply there, never on {siteConfig.name}, and applying is always free.</li>
            <li>A vacancy is removed when its published closing date has passed, when the employer&apos;s page says it has closed, or when it has left our sources.</li>
            <li>Details a posting doesn&apos;t give (a grade, a closing date) are left out, never guessed.</li>
          </ul>
          <p className="mt-3">{COVERAGE_CAVEAT}</p>
          <p className="mt-3 text-[0.98rem] text-slate">
            {siteConfig.name} is run by {siteConfig.operator.name}. It is independent and not affiliated with the UN, the EU or any employer listed.{" "}
            <Link href="/about" className="text-accent underline">More about how it works</Link>
          </p>
        </section>

        {groups.length ? (
          <section aria-labelledby="orgs-heading">
            <h2 id="orgs-heading" className="text-2xl font-semibold leading-tight">Organizations covered</h2>
            <p className="mt-3">
              The {n(c!.organizations.length)} organizations with open vacancies here right now, each with how many. The list changes as vacancies open and close.
            </p>
            <div className="mt-5 space-y-6">
              {groups.map((g) => (
                <div key={g.name}>
                  <h3 className="text-base font-semibold text-ink">{g.name} <span className="font-normal text-slate">({g.orgs.length})</span></h3>
                  <ul className="mt-2 grid gap-x-8 sm:grid-cols-2">
                    {g.orgs.map((o) => (
                      <li key={o.slug}>
                        <Link href={`/organizations/${o.slug}`} className="flex min-h-11 items-center justify-between gap-3 border-b border-rule py-1.5 text-[0.98rem] text-ink hover:text-accent sm:min-h-0">
                          <span className="min-w-0">{o.name}</span>
                          <span className="shrink-0 text-sm tabular-nums text-slate">{n(o.count)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section aria-labelledby="missing-heading">
          <h2 id="missing-heading" className="text-2xl font-semibold leading-tight">Something missing or wrong?</h2>
          <p className="mt-3">
            If an organization you follow isn&apos;t covered, or a listing is out of date, <Link href="/contact" className="text-accent underline">tell us</Link> and we&apos;ll look into it.
          </p>
        </section>
      </div>
    </>
  );
}
