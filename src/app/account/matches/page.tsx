import type { Metadata } from "next";
import Link from "next/link";
import { JobCard } from "@/components/job-card";
import { MatchReasons } from "@/components/match-reasons";
import { findByManageToken } from "@/lib/account";
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { cvMatchedJobs } from "@/lib/jobs";
import { getCv } from "@/lib/matching/cv";
import { GOOD } from "@/lib/matching/score";
import { formatDate, siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

// Private page, like /account: never indexed, cached or tracked; the account link is in the address.
export const metadata: Metadata = { title: "Your CV matches", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { searchParams: Promise<{ t?: string | string[] }> };

/** Every open vacancy that fits the subscriber's CV well, best first, each with what fits and what's missing. */
export default async function MatchesPage({ searchParams }: Props) {
  const raw = (await searchParams).t;
  const t = typeof raw === "string" ? raw : "";
  const acct = await findByManageToken(t);
  const back = `/account?t=${encodeURIComponent(t)}`;
  if (!acct) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 sm:px-6">
        <h1 className="text-[2rem] font-semibold text-ink">Your CV matches</h1>
        <p className="mt-3 text-lg text-slate">This account link isn&apos;t valid. Use the link in any of our emails, or ask for a new one.</p>
        <p className="mt-6"><Link href="/account/login" className="rounded-lg bg-brand px-5 py-3 font-semibold text-white hover:bg-accent">Email me my account link</Link></p>
      </div>
    );
  }
  const premium = LIVE_STATUSES.includes(acct.billing_status);
  const cv = premium ? await getCv(acct.id) : null;
  const jobs = cv ? await cvMatchedJobs(acct.id, { limit: 100, minScore: GOOD }) : [];

  let note: string;
  if (!premium) note = `Matching vacancies to your CV is part of ${siteConfig.premium.name}.`;
  else if (!cv) note = "Add your CV on your account page, and the vacancies that fit it are listed here.";
  else if (!cv.matched_at || cv.matched_at < cv.updated_at) note = "Your CV is being matched against every open vacancy. The list is ready within about two hours.";
  else if (!jobs.length) note = "No open vacancy fits your CV well right now. New vacancies are matched every few hours.";
  else note = `${jobs.length} open ${jobs.length === 1 ? "vacancy fits" : "vacancies fit"} your CV, best first. Updated ${formatDate(cv.matched_at)}; new vacancies are matched every few hours.`;

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <p><Link href={back} className="text-sm text-accent underline underline-offset-2">Your account</Link></p>
      <h1 className="mt-2 text-[2rem] font-semibold text-ink">Vacancies that fit your CV</h1>
      <p className="mt-2 text-[0.95rem] text-slate">{note}</p>
      {jobs.length ? (
        <ol className="mt-6 space-y-5">
          {jobs.map((j) => (
            <li key={j.id}>
              <JobCard job={j} headingLevel={2} />
              <MatchReasons score={j.match_score} reasons={j.match_reasons} />
            </li>
          ))}
        </ol>
      ) : null}
      <p className="mt-8 text-sm text-slate">
        {cv?.ai_consent_at
          ? "AI checks each vacancy's requirements against your CV: a tick for met, a half circle for partly met, a cross for missing, a question mark for what to check yourself."
          : "The ranking compares your CV with each vacancy's title and text, and checks the degree, years of experience and languages it asks for."}{" "}
        It&apos;s a guide, not a verdict: read each vacancy before you apply.
      </p>
    </div>
  );
}
