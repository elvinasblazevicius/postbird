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
import { FREE_CHECK, type FreeCheckState } from "@/lib/matching/free-check";
import { matchLabel } from "@/lib/matching/score";
import { formatDate, jobPath, siteConfig } from "@/lib/site";

const intro = "mt-1 text-[0.95rem] text-slate";
const link = "font-semibold text-accent underline underline-offset-2";

export function FreeCvCheck({ t, state, cv, matches, planHref }: { t: string; state: FreeCheckState; cv: SavedCv | null; matches: CvMatchedJob[]; planHref: string }) {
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
        {cv ? (
          <>
            <p className={intro}>
              Your free CV check compared your CV with {state.count ?? "the"} open {state.count === 1 ? "vacancy" : "vacancies"} for your search.
              {matches.length ? " These fit best:" : " None is a close fit right now."}
            </p>
            {matches.length ? (
              <ul className="mt-4 divide-y divide-rule border-y border-rule">
                {matches.map((j) => (
                  <li key={j.id} className="py-2.5">
                    <Link href={jobPath(j)} className="font-medium text-ink hover:text-accent">{j.title}</Link>
                    <p className="text-sm text-slate">{j.org_name ?? ""}{j.org_name ? " · " : ""}{matchLabel(j.match_score) ?? "Possible match"}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            {matches.length ? <p className="mt-4"><Link href="/account/matches" className="btn btn-primary">See what fits and what&apos;s missing</Link></p> : null}
          </>
        ) : (
          <p className={intro}>You&apos;ve used your free CV check, and your CV has been deleted.</p>
        )}
        <p className="mt-4 text-[0.95rem] text-ink">
          {name} compares your CV with every new vacancy, every day, and emails you the ones that fit. <a href={planHref} className={link}>See Plan and billing</a>.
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
          Your free CV check is running: your CV is being compared with the open vacancies for your search. It&apos;s ready within about two hours, and we&apos;ll email you.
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
  // Not used yet (or the CV was deleted, or AI matching turned off, before it ran).
  return (
    <>
      <p className={intro}>
        Check your CV once, free: AI compares it with up to {FREE_CHECK.screenMax} open vacancies for your search and shows the {FREE_CHECK.reviews} that fit best,
        with the requirements you meet and what&apos;s missing. {name} does this for every new vacancy, every day.
      </p>
      <CvUploadForm t={t} askAi label="Check my CV" />
      {kept}
    </>
  );
}
