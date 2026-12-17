/**
 * The CV section of the account page for someone without a plan: the one free CV check
 * (src/lib/matching/free-check.ts). Three states: not used yet (the upload form), waiting (the
 * matching job runs it within about two hours and emails them), and done (the best vacancies, with
 * a link to what fits and what's missing).
 */
import Link from "next/link";
import { CvDeleteButton, CvUploadForm } from "@/components/cv-forms";
import type { CvMatchedJob } from "@/lib/jobs";
import type { SavedCv } from "@/lib/matching/cv";
import { describeFacts } from "@/lib/matching/facts";
import { FREE_CHECK, freeCheckReopens, type FreeCheckState } from "@/lib/matching/free-check";
import { freeCheckScope, freeCheckVerdict } from "@/lib/matching/free-check-text";
import { fitLabel } from "@/lib/matching/score";
import { formatDate, jobPath, siteConfig } from "@/lib/site";

const intro = "mt-1 text-[0.95rem] text-slate";
const link = "font-semibold text-accent underline underline-offset-2";

/**
 * `open`: this month's free checks aren't used up (freeCheckBudgetOpen). `hadPlan`: the person has had Premium since,
 * so the free check's result is gone (their CV was matched as a member's).
 */
export function FreeCvCheck({ t, state, cv, matches, planHref, hasSearch, open, hadPlan }: { t: string; state: FreeCheckState; cv: SavedCv | null; matches: CvMatchedJob[]; planHref: string; hasSearch: boolean; open: boolean; hadPlan: boolean }) {
  const name = siteConfig.premium.name;
  const kept = (
    <p className="mt-4 text-sm text-slate">
      We keep only your CV&apos;s text, never show it to employers, and delete it 30 days after you added it unless you start {name}.{" "}
      <Link href="/privacy#cv" className="text-accent underline underline-offset-2">How we use your CV</Link>
    </p>
  );
  // Done, and the result is still there (the CV wasn't deleted since).
  if (state.doneAt) {
    return (
      <>
        {cv && !hadPlan ? (
          <>
            <p className={intro}>
              Your free CV check compared your CV with {freeCheckScope(state.count ?? 0, hasSearch)}. {freeCheckVerdict(matches.map((j) => j.match_score))}
            </p>
            {matches.length ? (
              <ul className="mt-4 divide-y divide-rule border-y border-rule">
                {matches.map((j) => (
                  <li key={j.id} className="py-2.5">
                    <Link href={jobPath(j)} className="font-medium text-ink hover:text-accent">{j.title}</Link>
                    <p className="text-sm text-slate">{j.org_name ?? ""}{j.org_name ? " · " : ""}{fitLabel(j.match_score)}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            {matches.length ? <p className="mt-4"><Link href="/account/matches" className="btn btn-primary">See what fits and what&apos;s missing</Link></p> : null}
          </>
        ) : (
          <p className={intro}>{cv ? "You've used your free CV check." : "You've used your free CV check, and your CV has been deleted."}</p>
        )}
        <p className="mt-4 text-[0.95rem] text-ink">
          {name} compares your CV with new vacancies in the places you search, every day, and emails you the ones that fit. <a href={planHref} className={link}>See Plan and billing</a>.
        </p>
        {cv ? <div className="mt-4"><CvDeleteButton t={t} /></div> : null}
        {cv ? kept : null}
      </>
    );
  }
  // Asked for, and waiting for the matching job (the CV is there and AI matching is agreed to).
  if (state.usedAt && cv?.ai_consent_at) {
    return (
      <>
        <p className="mt-1 text-[0.95rem] text-ink">
          {cv.file_name ? <><span className="font-medium">{cv.file_name}</span>, saved {formatDate(cv.updated_at)}</> : <>Your CV, saved {formatDate(cv.updated_at)}</>}
        </p>
        {describeFacts(cv.facts) ? <p className="text-sm text-slate">We read: {describeFacts(cv.facts)}.</p> : null}
        <p className="mt-3 rounded-lg bg-remote-bg p-3 text-[0.95rem] text-ink">
          {state.slow
            ? "Your free CV check is taking longer than usual. We'll email you as soon as it's ready."
            : `Your free CV check is running: your CV is being compared with open vacancies, ${hasSearch ? "those for your search first" : "the newest first"}. It's ready within about two hours, and we'll email you.`}
        </p>
        <details className="mt-5 [&[open]>summary]:mb-1">
          <summary className="cursor-pointer text-sm text-accent underline underline-offset-2">Replace or delete your CV</summary>
          <CvUploadForm t={t} replacing />
          <div className="mt-4"><CvDeleteButton t={t} /></div>
        </details>
        {kept}
      </>
    );
  }
  // Not used yet (or the CV was deleted, or AI matching turned off, before it ran), but this month's are used up.
  if (!open) {
    return (
      <p className={intro}>
        This month&apos;s free CV checks are used up. They open again on {freeCheckReopens()}. {name} compares your CV with new vacancies in the places you search, every day.{" "}
        <a href={planHref} className={link}>See Plan and billing</a>.
      </p>
    );
  }
  // Not used yet (or the CV was deleted, or AI matching turned off, before it ran).
  return (
    <>
      <p className={intro}>
        Check your CV once, free: AI compares it with up to {FREE_CHECK.screenMax} open vacancies, {hasSearch ? "those for your search first" : "the newest first"}, and shows the{" "}
        {FREE_CHECK.reviews} that fit best, with the requirements you meet and what&apos;s missing. We&apos;ll email you when it&apos;s ready. {name} does this for every new
        vacancy, every day.
      </p>
      <CvUploadForm t={t} askAi label="Check my CV" />
      {kept}
    </>
  );
}
