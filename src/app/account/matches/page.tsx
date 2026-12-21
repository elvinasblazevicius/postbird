import type { Metadata } from "next";
import Link from "next/link";
import { JobCard } from "@/components/job-card";
import { MatchReasons } from "@/components/match-reasons";
import { cookies } from "next/headers";
import { findByManageToken } from "@/lib/account";
import { ACCOUNT_COOKIE } from "@/lib/account-session";
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { cvMatchedJobs, filtersFromQuery, withSearchIntent } from "@/lib/jobs";
import { getCv } from "@/lib/matching/cv";
import { FREE_CHECK, freeCheckState, hasNamedSearch } from "@/lib/matching/free-check";
import { freeCheckScope, freeCheckVerdict } from "@/lib/matching/free-check-text";
import { listSavedSearches } from "@/lib/saved-searches";
import { GOOD } from "@/lib/matching/score";
import { aiBudgetUsedUp, MATCH_RUNNING, MATCH_SLOW, matchAskedAt, matchProgress } from "@/lib/matching/progress";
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
  // Only for a confirmed address, as on the account page.
  const free = acct.billing_status === "none" && FREE_CHECK.enabled && acct.status === "confirmed" ? await freeCheckState(acct.id).catch(() => null) : null;
  const cv = premium || free?.usedAt ? await getCv(acct.id) : null;
  // While the CV is matched again (replaced, AI matching turned back on, or where matches come from changed), the
  // matches made before that aren't shown: they belong to the previous CV or choice. Those of the new run are.
  const progress = premium && cv?.ai_consent_at ? matchProgress(cv, { budgetUsedUp: !cv.matched_at || cv.matched_at < cv.updated_at ? await aiBudgetUsedUp() : false }) : null;
  const pending = progress === "running" || progress === "slow";
  const jobs = !cv ? [] : premium ? await cvMatchedJobs(acct.id, { limit: 100, minScore: GOOD, computedSince: pending ? matchAskedAt(cv) : undefined }) : free?.doneAt && acct.billing_status === "none" ? await cvMatchedJobs(acct.id, { limit: FREE_CHECK.reviews, minScore: 0 }) : [];

  let note: string;
  if (free?.doneAt && cv && acct.billing_status === "none") {
    note = `Your free CV check compared your CV with ${freeCheckScope(free.count ?? 0, await hasNamedSearch(acct.id))}. ${freeCheckVerdict(jobs.map((j) => j.match_score))}`;
  } else if (free?.doneAt) note = cv ? "You've used your free CV check." : "You've used your free CV check, and your CV has been deleted.";
  else if (free?.usedAt && cv?.ai_consent_at) note = free.slow ? "Your free CV check is taking longer than usual. We'll email you as soon as it's ready." : "Your free CV check is running. It's ready within about two hours, and we'll email you.";
  else if (free) note = "Add your CV on your account page for one free CV check: the vacancies that fit it best, with what you meet and what's missing.";
  else if (!premium) note = `Matching vacancies to your CV is part of ${siteConfig.premium.name}.`;
  else if (!cv) note = "Add your CV on your account page, and the vacancies that fit it are listed here.";
  else if (!cv.ai_consent_at) note = "Turn on AI matching on your account page, and the vacancies that fit your CV are listed here.";
  else if (pending) note = `${progress === "slow" ? MATCH_SLOW : MATCH_RUNNING}${jobs.length ? " The first matches are below; more may come as matching goes on." : ""}`;
  else if (!jobs.length) {
    // Matching keeps to the places of the member's searches unless they chose anywhere; say so, and how to widen it.
    const placed = !acct.cv_match_anywhere && (await listSavedSearches(acct.id)).some((s) => { const f = withSearchIntent(filtersFromQuery(s.search)); return !!(f.country?.length || f.region?.length || f.remote); });
    note = placed
      ? "No open vacancy in the places you search fits your CV well right now. New vacancies are matched every few hours, and you can choose matches from anywhere on your account page."
      : "No open vacancy fits your CV well right now. New vacancies are matched every few hours.";
  }
  else note = `${jobs.length} open ${jobs.length === 1 ? "vacancy fits" : "vacancies fit"} your CV, best first. Updated ${formatDate(cv.matched_at)}; new vacancies are matched every few hours.`;

  return (
    <div className="wrap-text py-12">
      <p><Link href={back} className="text-sm text-accent underline underline-offset-2">Your account</Link></p>
      <h1 className="mt-2 text-ink">{free ? "Your free CV check" : "Vacancies that fit your CV"}</h1>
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
      {free?.doneAt && acct.billing_status === "none" ? (
        <div className="mt-8 rounded-xl border border-rule bg-mist p-5">
          <p className="font-semibold text-ink">This was your one free CV check.</p>
          <p className="mt-1 text-[0.95rem] text-ink">
            {siteConfig.premium.name} compares your CV with new vacancies in the places you search, every day, and emails you the ones that fit.
          </p>
          <p className="mt-3"><Link href="/pricing" className="btn btn-gold">See {siteConfig.premium.name}</Link></p>
        </div>
      ) : null}
      {jobs.length ? <p className="mt-8 text-sm text-slate">
        AI checks each vacancy&apos;s requirements against your CV: a tick for met, a half circle for partly met, a cross for missing, a question mark for
        what to check yourself.{" "}
        It&apos;s a guide, not a verdict: read each vacancy before you apply.
      </p> : null}
    </div>
  );
}
