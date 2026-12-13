import type { Metadata } from "next";
import Link from "next/link";
import { JobCard } from "@/components/job-card";
import { MatchReasons } from "@/components/match-reasons";
import { cookies } from "next/headers";
import { findByManageToken } from "@/lib/account";
import { ACCOUNT_COOKIE } from "@/lib/account-session";
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { cvMatchedJobs } from "@/lib/jobs";
import { getCv } from "@/lib/matching/cv";
import { FREE_CHECK, freeCheckState } from "@/lib/matching/free-check";
import { GOOD } from "@/lib/matching/score";
import { formatDate, siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

// Private page, like /account: never indexed, cached or tracked; the account link is in the address.
export const metadata: Metadata = { title: "Your CV matches", robots: { index: false, follow: false }, referrer: "no-referrer" };


/** Every open vacancy that fits the subscriber's CV well, best first, each with what fits and what's missing. */
export default async function MatchesPage() {
  const acct = await findByManageToken((await cookies()).get(ACCOUNT_COOKIE)?.value);
  const back = "/account";
  if (!acct) {
    return (
      <div className="wrap-text py-20">
        <h1 className="text-ink">Your CV matches</h1>
        <p className="mt-3 text-lg text-slate">This browser is no longer signed in (perhaps &quot;Sign out on all devices&quot; was chosen). Sign in again.</p>
        <p className="mt-6"><Link href="/account/login?next=/account/matches" className="btn btn-primary">Email me a sign-in link</Link></p>
      </div>
    );
  }
  const premium = LIVE_STATUSES.includes(acct.billing_status);
  // Without a plan: the result of the one free CV check (src/lib/matching/free-check.ts), if it was used.
  const free = !premium && FREE_CHECK.enabled ? await freeCheckState(acct.id).catch(() => null) : null;
  const cv = premium || free?.usedAt ? await getCv(acct.id) : null;
  const jobs = !cv ? [] : premium ? await cvMatchedJobs(acct.id, { limit: 100, minScore: GOOD }) : free?.doneAt ? await cvMatchedJobs(acct.id, { limit: FREE_CHECK.reviews, minScore: 0 }) : [];

  let note: string;
  if (free?.doneAt && cv) {
    note = jobs.length
      ? `Your free CV check compared your CV with ${free.count ?? "the"} open ${free.count === 1 ? "vacancy" : "vacancies"} for your search. ${jobs.length === 1 ? "This one fits" : `These ${jobs.length} fit`} best.`
      : `Your free CV check compared your CV with ${free.count ?? "the"} open ${free.count === 1 ? "vacancy" : "vacancies"} for your search. None is a close fit right now.`;
  } else if (free?.usedAt && !free.doneAt && cv?.ai_consent_at) note = "Your free CV check is running. It's ready within about two hours, and we'll email you.";
  else if (free && !free.doneAt) note = "Add your CV on your account page for one free check: the vacancies for your search that fit it best, with what you meet and what's missing.";
  else if (!premium) note = `Matching vacancies to your CV is part of ${siteConfig.premium.name}.`;
  else if (!cv) note = "Add your CV on your account page, and the vacancies that fit it are listed here.";
  else if (!cv.ai_consent_at) note = "Turn on AI matching on your account page, and the vacancies that fit your CV are listed here.";
  else if (!cv.matched_at || cv.matched_at < cv.updated_at) note = "Your CV is being matched against every open vacancy. The list is ready within about two hours.";
  else if (!jobs.length) note = "No open vacancy fits your CV well right now. New vacancies are matched every few hours.";
  else note = `${jobs.length} open ${jobs.length === 1 ? "vacancy fits" : "vacancies fit"} your CV, best first. Updated ${formatDate(cv.matched_at)}; new vacancies are matched every few hours.`;

  return (
    <div className="wrap-text py-12">
      <p><Link href={back} className="text-sm text-accent underline underline-offset-2">Your account</Link></p>
      <h1 className="mt-2 text-ink">Vacancies that fit your CV</h1>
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
      {free?.doneAt ? (
        <div className="mt-8 rounded-xl border border-rule bg-mist p-5">
          <p className="font-semibold text-ink">This was your one free CV check.</p>
          <p className="mt-1 text-[0.95rem] text-ink">
            {siteConfig.premium.name} compares your CV with every new vacancy, every day, and emails you the ones that fit.
          </p>
          <p className="mt-3"><Link href="/pricing" className="btn btn-primary">See {siteConfig.premium.name}</Link></p>
        </div>
      ) : null}
      <p className="mt-8 text-sm text-slate">
        AI checks each vacancy&apos;s requirements against your CV: a tick for met, a half circle for partly met, a cross for missing, a question mark for
        what to check yourself.{" "}
        It&apos;s a guide, not a verdict: read each vacancy before you apply.
      </p>
    </div>
  );
}
