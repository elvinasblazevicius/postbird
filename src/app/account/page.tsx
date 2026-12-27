import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { AccountNotice, AccountUnsubscribe, CancelPlanButton, DeleteAccountForm, DeleteWhenPlanEndsForm, FrequencyForm, KeepAccountButton, PortalButton, RemoveSearchButton, RenameSearchForm, RestartPlanButton, FollowSearchButton, ResubscribeButton, StartWeeklyButton } from "@/components/account-forms";
import { AiMatchingForm, CvDeleteButton, CvPlacesForm, CvUploadForm } from "@/components/cv-forms";
import { ForgetAccount } from "@/components/forget-account";
import { RememberPremium } from "@/components/premium-member";
import { findByManageToken, type Account } from "@/lib/account";
import { ACCOUNT_COOKIE } from "@/lib/account-session";
import { BILLING_LIVE } from "@/lib/billing/live";
import { hadTrialBefore, LIVE_STATUSES } from "@/lib/billing/subscriptions";
import { trialUsedElsewhere } from "@/lib/billing/trial-markers";
import { CARD_STATEMENT_LINE, planDescription } from "@/lib/early-access-copy";
import { cvMatchedJobs, filtersFromQuery, withSearchIntent } from "@/lib/jobs";
import { FreeCvCheck } from "@/components/free-cv-check";
import { getCv } from "@/lib/matching/cv";
import { FREE_CHECK, freeCheckBudgetOpen, shownFreeCheck } from "@/lib/matching/free-check";
import { describeFacts } from "@/lib/matching/facts";
import { fitLabel, GOOD } from "@/lib/matching/score";
import { aiBudgetUsedUp, MATCH_RUNNING, MATCH_SLOW, matchProgress } from "@/lib/matching/progress";
import { planEndDate } from "@/lib/delete-account";
import { nextEmailLine } from "@/lib/next-email";
import { listSavedJobs } from "@/lib/saved-jobs";
import { FREE_SAVED_SEARCHES } from "@/lib/saved-search-limit";
import { alertDescription, alertTitle, listSavedSearches, MAX_SAVED_SEARCHES, searchLimit } from "@/lib/saved-searches";
import { formatDate, jobPath, siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

// Private page: never indexed (the X-Robots-Tag header in next.config.ts says the same) and never tracked (see isPrivatePath).
// The account comes from this browser's sign-in cookie, never from the address (src/proxy.ts sends a
// browser without it to the sign-in page). No referrer goes to any other site.
// "same-origin": nothing about this page reaches another site, and its forms (sign out) still carry this site's
// Origin, which the same-site check needs in browsers without Sec-Fetch-Site (with "no-referrer" they send "Origin: null").
export const metadata: Metadata = { title: "Your account", robots: { index: false, follow: false }, referrer: "same-origin" };


const STATUS_TEXT: Record<Account["billing_status"], string> = {
  none: "No paid plan",
  trialing: "Free trial",
  active: "Active",
  past_due: "Payment overdue",
  paused: "Paused",
  canceled: "Canceled",
};

/** A plan date already past (the end not yet confirmed by Stripe): shown in the past tense. */
const isPast = (d: Date | string) => new Date(d).getTime() < Date.now();

function planLines(a: Account): string[] {
  const lines: string[] = [];
  if (a.plan_gift && a.billing_status === "active") {
    lines.push("Your daily alerts are free: nothing is charged, now or later.");
  } else if (a.billing_status === "trialing" && a.trial_ends_at) {
    // A date already past (Stripe hasn't confirmed the end yet): said in the past tense.
    const past = new Date(a.trial_ends_at).getTime() < Date.now();
    lines.push(a.cancel_at ? (past ? `Your trial ended on ${formatDate(a.trial_ends_at)} and didn't renew. Nothing is charged.` : `Your trial ends on ${formatDate(a.trial_ends_at)} and won't renew. Nothing more will be charged.`) : past ? `Your free trial ended on ${formatDate(a.trial_ends_at)}, and your first payment is being processed.` : `Your free trial ends on ${formatDate(a.trial_ends_at)}. Your first payment is taken then unless you cancel before.`);
  } else if (a.billing_status === "active" && a.current_period_end) {
    lines.push(a.cancel_at ? (new Date(a.cancel_at).getTime() < Date.now() ? `Canceled: your plan ended on ${formatDate(a.cancel_at)} and didn't renew.` : `Canceled: your plan stays on until ${formatDate(a.cancel_at)} and won't renew.`) : `Renews on ${formatDate(a.current_period_end)}.`);
  } else if (a.billing_status === "past_due") {
    lines.push("Your last payment didn't go through, so alerts are on hold. Update your card under “Manage billing” to restart them.");
  } else if (a.billing_status === "paused") {
    lines.push("Your plan is paused, so alerts are on hold.");
  } else if (a.billing_status === "canceled") {
    lines.push(a.canceled_at ? `Your plan ended on ${formatDate(a.canceled_at)}. No more daily alerts are sent.` : "Your plan has ended. No more daily alerts are sent.");
  }
  return lines;
}

export default async function AccountPage() {
  const acct = await findByManageToken((await cookies()).get(ACCOUNT_COOKIE)?.value);
  if (!acct) {
    return (
      <div className="wrap-text py-20">
        <ForgetAccount />
        <h1 className="text-ink">Your account</h1>
        <p className="mt-3 text-lg text-slate">This browser is no longer signed in (perhaps &quot;Sign out on all devices&quot; was chosen). Sign in again.</p>
        <p className="mt-6">
          <Link href="/account/login" className="btn btn-primary">Email me a sign-in link</Link>
        </p>
      </div>
    );
  }

  const searches = await listSavedSearches(acct.id);
  // One free trial per email address: only an address that never had a plan is offered it.
  const hadPlan = hadTrialBefore(acct, await trialUsedElsewhere(acct.email, acct.id));
  const alertsOn = acct.billing_status === "trialing" || acct.billing_status === "active";
  const paying = LIVE_STATUSES.includes(acct.billing_status);
  // A running paid plan (not a free one given by the owner) is canceled before the account can be deleted (src/lib/delete-account.ts).
  const paidRunning = paying && !acct.plan_gift && Boolean(acct.paddle_subscription_id);
  const limit = searchLimit(acct);
  const followed = searches.filter((s) => !s.paused).length;
  // Billing (Stripe's portal) once there is a Stripe customer or subscription; the customer is checked against this address before it opens.
  const billing = Boolean(acct.paddle_customer_id || acct.paddle_subscription_id);
  // The free weekly email goes only to confirmed addresses without a plan.
  const weekly = siteConfig.freeWeeklyEmail && !paying && acct.weekly_email && acct.status === "confirmed";
  // The CV and its best matches (Premium).
  // Without a plan: an early member's one free CV check (src/lib/matching/free-check.ts).
  const freeCheck = await shownFreeCheck(acct);
  const freeCheckOpen = freeCheck && !freeCheck.usedAt ? await freeCheckBudgetOpen().catch(() => false) : true;
  // Any CV kept for the account is shown with its Delete button, with or without a plan (an ex-member's, or a free
  // check's after unsubscribing), so it can always be seen and deleted here.
  const cv = await getCv(acct.id).catch(() => null);
  const topMatches = !cv?.matched_at ? []
    : paying ? await cvMatchedJobs(acct.id, { limit: 3, minScore: GOOD }).catch(() => [])
    : freeCheck?.doneAt && acct.billing_status === "none" ? await cvMatchedJobs(acct.id, { limit: FREE_CHECK.reviews, minScore: 0 }).catch(() => []) : [];
  const matchesUrl = "/account/matches";
  const card = "rounded-xl border border-rule bg-paper p-6";

  const how = acct.frequency === "weekly" ? "Weekly" : "Daily";
  const saved = await listSavedJobs(acct.id).catch(() => []);
  const applied = saved.filter((j) => j.stage && j.stage !== "saved").length;
  const aiOn = Boolean(cv?.ai_consent_at);
  // Ready, running, or taking longer than usual (hours since it was asked for, or this month's AI budget used up).
  const progress = paying && cv && aiOn ? matchProgress(cv, { budgetUsedUp: !cv.matched_at || cv.matched_at < cv.updated_at ? await aiBudgetUsedUp() : false }) : null;
  const matchesReady = progress === "ready";
  const unsubscribed = acct.status === "unsubscribed";
  // When the next email can come (only if there's something new): paid alerts by their frequency, or the free Monday email.
  const lastAlert = searches.reduce<Date | null>((m, x) => (x.last_sent_at && (!m || x.last_sent_at > m) ? x.last_sent_at : m), null);
  // Their Premium ended and they never had the free email: no email is sent, and the account goes 30 days after the end.
  const ended = siteConfig.freeWeeklyEmail && !paying && !weekly && acct.billing_status === "canceled" && acct.status === "confirmed";
  const nextEmail = acct.status !== "confirmed" ? null
    : paying ? (alertsOn && searches.length ? nextEmailLine({ kind: acct.frequency, lastSentAt: lastAlert }) : null)
    : weekly ? nextEmailLine({ kind: "free-weekly", lastSentAt: acct.last_digest_at ?? null }) : null;
  // A running paid plan's end if it doesn't renew, and whether the account is to be deleted then (migration 069).
  // Marked for deletion: shown (with "Keep my account") until the daily job deletes it, also after the plan has ended.
  const deleteAtEnd = Boolean(acct.delete_requested_at);
  const planEnds = paidRunning || deleteAtEnd ? planEndDate(acct) : null;

  // The summary at the top: one tile per part of the account, each a link to its section.
  const planTile = {
    value: paying ? (acct.plan_gift ? `${siteConfig.premium.name}, free` : siteConfig.premium.name) : "Free",
    detail:
      acct.billing_status === "trialing" && acct.trial_ends_at ? (acct.cancel_at ? `${isPast(acct.trial_ends_at) ? "Trial ended" : "Trial ends"} ${formatDate(acct.trial_ends_at)}` : `Trial until ${formatDate(acct.trial_ends_at)}`)
      : acct.billing_status === "active" && acct.plan_gift ? "Nothing to pay"
      : acct.billing_status === "active" && acct.current_period_end ? (acct.cancel_at ? `${isPast(acct.cancel_at) ? "Ended" : "Ends"} ${formatDate(acct.cancel_at)}` : `Renews ${formatDate(acct.current_period_end)}`)
      : acct.billing_status === "none" ? (BILLING_LIVE && !hadPlan ? `Try ${siteConfig.premium.name} free` : "No plan")
      : STATUS_TEXT[acct.billing_status],
  };
  const alertTile = unsubscribed
    ? { value: "Unsubscribed", detail: "No emails are sent" }
    : paying
    ? alertsOn ? { value: `${how} email`, detail: searches.length ? `${searches.length} ${searches.length === 1 ? "search" : "searches"}` : "No search yet" } : { value: "On hold", detail: "See Plan and billing" }
    : weekly ? { value: "Weekly email", detail: searches.length ? `${followed} ${followed === 1 ? "search" : "searches"}, Mondays` : "Newest vacancies, Mondays" }
    : { value: "Off", detail: searches.length ? "No email is sent" : "Add a search on the jobs page" };
  const cvTile = freeCheck ? (freeCheck.doneAt ? (cv ? { value: "Free CV check done", detail: "See the result below" } : { value: "Free CV check used", detail: "CV deleted" }) : freeCheck.usedAt && cv ? { value: "Free CV check running", detail: "Ready within two hours" } : freeCheckOpen ? { value: "One free CV check", detail: "Add your CV below" } : { value: "Free CV checks", detail: "Used up this month" })
    : !paying ? (cv ? { value: "CV saved", detail: "See or delete it below" } : { value: "Not included", detail: `Comes with ${siteConfig.premium.name}` })
    : !cv ? { value: "No CV yet", detail: "Add it below" }
    : !aiOn ? { value: "AI matching off", detail: "Turn it on below" }
    : { value: "AI matching on", detail: matchesReady ? `${topMatches.length ? "Good matches found" : "No strong match yet"}` : progress === "slow" ? "Taking longer than usual" : "Matching in progress" };
  const tiles = [
    { href: "#alerts", label: "Job alerts", ...alertTile },
    { href: "#cv", label: "CV matching", ...cvTile },
    { href: "/saved", label: "Saved jobs", value: `${saved.length} saved`, detail: saved.length ? (applied ? `${applied} with progress noted` : "Open your list") : "Bookmark vacancies to keep them" },
    { href: "#plan", label: "Plan", ...planTile },
  ];
  const sectionHead = "flex flex-wrap items-start justify-between gap-3";
  // A CV kept without a plan (an ex-member's, a free check's after unsubscribing, or one a free check didn't use):
  // always shown with its Delete button, so it can be seen and deleted.
  const storedCv = cv ? (
    <div className="mt-2">
      <p className="text-[0.95rem] text-ink">
        {cv.file_name ? <><span className="font-medium">{cv.file_name}</span>, saved {formatDate(cv.updated_at)}</> : <>Your CV, saved {formatDate(cv.updated_at)}</>}
      </p>
      <p className="text-sm text-slate">It isn&apos;t matched to new vacancies without {siteConfig.premium.name}, and it&apos;s deleted 30 days after you added it or your plan ended, whichever is later.</p>
      <div className="mt-3"><CvDeleteButton t={acct.manage_token} /></div>
    </div>
  ) : null;
  const intro = "mt-1 text-[0.95rem] text-slate";
  const link = "font-semibold text-accent underline underline-offset-2";

  return (
    <div className="wrap-text py-12">
      <RememberPremium premium={alertsOn} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-ink">Your account</h1>
          <p className="mt-1 truncate text-slate">{acct.email}</p>
        </div>
        {/* This browser remembers the account (src/lib/account-session.ts) until signed out here. */}
        <form action="/account/signout" method="post">
          <button type="submit" className="btn btn-sm btn-quiet relative before:absolute before:-inset-x-1 before:-inset-y-3 before:content-['']">Sign out</button>
        </form>
      </div>

      {/* At a glance: each tile opens its section. */}
      <nav aria-label="Your account at a glance" className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <Link key={tile.label} href={tile.href.startsWith("#") ? tile.href : `${tile.href}`} className="group rounded-xl border border-rule bg-paper p-4 no-underline hover:border-accent">
            <span className="block text-sm text-slate">{tile.label}</span>
            <span className="mt-1 block font-semibold text-ink group-hover:text-accent">{tile.value}</span>
            <span className="mt-0.5 block text-sm text-slate">{tile.detail}</span>
          </Link>
        ))}
      </nav>

      {/* The step that makes Premium most useful, right under the summary until it's done. */}
      {paying && !cv ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-gold bg-[#fff8e6] px-5 py-4">
          <div className="min-w-0">
            <p className="font-semibold text-ink">Next: add your CV</p>
            <p className="mt-0.5 text-[0.95rem] text-ink">AI checks each new vacancy&apos;s requirements against it and puts the best matches in your alerts.</p>
          </div>
          <a href="#cv" className="btn btn-gold">Add your CV</a>
        </div>
      ) : null}

      {paying && !alertsOn ? (
        <p className="mt-4 rounded-lg border border-[#f0d9b5] bg-signal-bg px-4 py-3 text-[0.95rem] text-ink">
          Your alerts are on hold. <a href="#plan" className={link}>See Plan and billing</a> to restart them.
        </p>
      ) : null}

      {/* 1. What we send: the searches (added on the jobs page) and how often. */}
      <section id="alerts" className={`${card} mt-6 scroll-mt-24`} aria-labelledby="searches-h">
        <div className={sectionHead}>
          <div className="min-w-0">
            <h2 id="searches-h" className="h2-sub text-ink">Job alerts</h2>
            <p className={intro}>
              {unsubscribed
                ? paying
                  ? "You're unsubscribed, so we don't email you. Your searches are kept for when you turn emails back on."
                  : "You're unsubscribed, so we don't email you. Your account and searches are deleted 30 days after unsubscribing, unless you turn emails back on."
                : paying
                ? "One email with the new vacancies for all your searches."
                : weekly
                  ? `Your free email on Mondays lists the past week's new vacancies for your ${followed > 1 ? "searches" : "search"}.`
                  : ended ? "Your Premium plan has ended, so no alerts are sent. " + `The free plan emails you new vacancies for ${limit > FREE_SAVED_SEARCHES ? "your saved searches" : "one search"} every Monday. Without it, your account${searches.length ? " and searches are" : " is"} deleted 30 days after the plan ended.`
                  : siteConfig.freeWeeklyEmail ? "Save a search and its new vacancies come in a free email every Monday." : "Save a search to get its new vacancies by email."}
            </p>
          </div>
          {unsubscribed ? <ResubscribeButton t={acct.manage_token} /> : paying ? <FrequencyForm t={acct.manage_token} current={acct.frequency} /> : ended ? <StartWeeklyButton t={acct.manage_token} /> : null}
        </div>
        {nextEmail ? <p className="mt-2 text-sm text-slate">{nextEmail}</p> : null}

        {/* "Alert removed", with Undo: the removed alert's row is gone, so the message is shown here. */}
        <AccountNotice area="alerts" />
        {searches.length ? (
          <ul className="mt-5 divide-y divide-rule border-y border-rule">
            {searches.map((s) => {
              // The member's name for the alert, with its search in words below it; without a name, the search in words.
              const title = alertTitle(s);
              return (
              // From sm up the buttons keep their own column, so they line up however long the search's description is;
              // on phones they go under the text, which keeps the full width.
              <li key={s.id} className="grid grid-cols-1 items-start gap-x-4 gap-y-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {title}
                    {s.paused ? <span className="ml-2 inline-block rounded-full bg-mist px-2.5 py-0.5 align-middle text-xs font-semibold text-slate">Paused</span> : null}
                  </p>
                  {s.name ? <p className="text-sm text-slate">{alertDescription(s)}</p> : null}
                  <p className="text-sm text-slate">
                    {s.last_sent_at ? `Last alert ${formatDate(s.last_sent_at)}` : "No alert sent yet"}
                    {" · "}
                    <Link href={s.search ? `/jobs?${s.search}` : "/jobs"} className="text-accent underline underline-offset-2">See matching jobs</Link>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {s.paused && weekly ? <FollowSearchButton t={acct.manage_token} id={s.id} name={title} /> : null}
                  {/* Edit: the search page with this alert's filters; its button then saves the changes over this alert. */}
                  {/* editname: what the member calls it (its name, or its search in words); named: it has a name of its own. */}
                  <Link href={`/jobs?${s.search ? `${s.search}&` : ""}edit=${s.id}&editname=${encodeURIComponent(title)}${s.name ? "&named=1" : ""}`} aria-label={`Edit alert: ${title}`} className="inline-flex min-h-11 items-center rounded-lg border border-rule bg-paper px-4 text-sm font-semibold text-ink hover:border-accent hover:text-accent">Edit</Link>
                  <RemoveSearchButton t={acct.manage_token} id={s.id} name={title} search={s.search} alertName={s.name} at={new Date(s.created_at).toISOString()} />
                </div>
                {/* Its own row across the full width, so the name field isn't squeezed beside the buttons. */}
                <div className="-mt-1 sm:col-span-2">
                  <RenameSearchForm t={acct.manage_token} id={s.id} name={s.name} title={title} />
                </div>
              </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-5 rounded-lg bg-mist p-3 text-[0.95rem] text-ink">
            {weekly ? "You have no saved search, so your Monday email lists the week's newest vacancies." : "You have no saved search yet, so no alerts are sent."}
          </p>
        )}

        {/* Searches are added on the jobs page only, where the results show what the alert will send. */}
        <p className="mt-4 text-[0.95rem] text-ink">
          {ended && searches.length ? (
            <>These searches are kept until then. {BILLING_LIVE ? <>{siteConfig.premium.name} follows them all again. <a href="#plan" className={link}>See Plan and billing</a></> : null}</>
          ) : searches.length >= limit && limit === FREE_SAVED_SEARCHES ? (
            <>
              {searches.length > limit
                ? <>The free plan follows one search, so the {searches.length === 2 ? "other is" : "others are"} paused.</>
                : <>The free plan follows one search. Choose Edit to follow something else.</>}{" "}
              {BILLING_LIVE ? <>{siteConfig.premium.name} follows up to {MAX_SAVED_SEARCHES}. <a href="#plan" className={link}>See Plan and billing</a></> : null}
            </>
          ) : searches.length >= limit ? (
            <>You have {limit} saved searches, the most an account can keep. Remove one to add another.</>
          ) : (
            <>
              <Link href="/jobs" className={link}>Search the jobs</Link>, then choose &ldquo;Email me new jobs for this search&rdquo; to add one.
            </>
          )}
        </p>
      </section>

      {/* 2. The CV (Premium). */}
      <section id="cv" className={`${card} mt-6 scroll-mt-24`} aria-labelledby="cv-h">
        <h2 id="cv-h" className="h2-sub text-ink">CV matching</h2>
        {/* "Your CV is deleted": its forms go away with it, so the message is shown here. */}
        <AccountNotice area="cv" />
        {freeCheck ? (
          <>
            <FreeCvCheck t={acct.manage_token} state={freeCheck} cv={cv} matches={topMatches} planHref="#plan" hasSearch={searches.some((s) => s.search)}
              open={freeCheckOpen} hadPlan={acct.billing_status !== "none"} />
            {/* The finished check shows its own Delete button; a running one shows the CV, so only the button is added. */}
            {!cv || freeCheck.doneAt ? null : freeCheck.usedAt && cv.ai_consent_at ? <div className="mt-4"><CvDeleteButton t={acct.manage_token} /></div> : storedCv}
          </>
        ) : !paying ? (
          <>
            {storedCv}
            <p className={cv ? "mt-4 text-[0.95rem] text-slate" : intro}>
              With {siteConfig.premium.name}, add your CV and AI checks each vacancy&apos;s requirements against it, showing what fits and what&apos;s missing.
              {BILLING_LIVE ? <> <a href="#plan" className={link}>See Plan and billing</a>.</> : null}
            </p>
          </>
        ) : !cv ? (
          <>
            <p className={intro}>Add your CV and AI checks each vacancy&apos;s requirements against it. The best new matches come in your alerts.</p>
            <CvUploadForm t={acct.manage_token} askAi />
          </>
        ) : (
          <>
            <p className="mt-1 text-[0.95rem] text-ink">
              {cv.file_name ? <><span className="font-medium">{cv.file_name}</span>, saved {formatDate(cv.updated_at)}</> : <>Your CV, saved {formatDate(cv.updated_at)}</>}
            </p>
            {describeFacts(cv.facts) ? <p className="text-sm text-slate">We read: {describeFacts(cv.facts)}.</p> : null}
            <AiMatchingForm t={acct.manage_token} on={aiOn} />
            {aiOn ? (
              <CvPlacesForm t={acct.manage_token} anywhere={!!acct.cv_match_anywhere}
                places={searches.some((s) => { const f = withSearchIntent(filtersFromQuery(s.search)); return !!(f.country?.length || f.region?.length || f.remote); })} />
            ) : null}
            {!aiOn ? null : !matchesReady ? (
              <p className="mt-3 rounded-lg bg-remote-bg p-3 text-[0.95rem] text-ink">{progress === "slow" ? MATCH_SLOW : MATCH_RUNNING}</p>
            ) : topMatches.length ? (
              <ul className="mt-4 divide-y divide-rule border-y border-rule">
                {topMatches.map((j) => (
                  <li key={j.id} className="py-2.5">
                    <Link href={jobPath(j)} className="font-medium text-ink hover:text-accent">{j.title}</Link>
                    <p className="text-sm text-slate">{j.org_name ?? ""}{j.org_name ? " · " : ""}{fitLabel(j.match_score)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[0.95rem] text-slate">No open vacancy fits your CV well right now. New vacancies are matched every few hours.</p>
            )}
            {matchesReady ? (
              <p className="mt-4"><Link href={matchesUrl} className="btn btn-primary">See all your matches</Link></p>
            ) : null}
            <details className="mt-5 [&[open]>summary]:mb-1">
              <summary className="cursor-pointer text-sm text-accent underline underline-offset-2">Replace or delete your CV</summary>
              <CvUploadForm t={acct.manage_token} replacing askAi={!aiOn} />
              <div className="mt-4"><CvDeleteButton t={acct.manage_token} /></div>
            </details>
          </>
        )}
        {paying || (cv && !freeCheck) ? (
          <p className="mt-4 text-sm text-slate">
            We keep only your CV&apos;s text and never show it to employers. <Link href="/privacy#cv" className="text-accent underline underline-offset-2">How we use your CV</Link>
          </p>
        ) : null}
      </section>

      {/* 3. Saved vacancies (kept with the account; deadline reminders with Premium). */}
      <section className={`${card} mt-6`} aria-labelledby="saved-h">
        <div className={sectionHead}>
          <div className="min-w-0">
            <h2 id="saved-h" className="h2-sub text-ink">Saved jobs</h2>
            <p className={intro}>
              {saved.length
                ? `${saved.length} saved${applied ? `, ${applied} with progress noted` : ""}.`
                : "Use the bookmark on any vacancy to keep it here and on all your devices."}
              {alertsOn ? " We remind you 3 days before a saved vacancy closes." : null}
            </p>
          </div>
          <Link href="/saved" className="btn btn-sm btn-quiet">Open saved jobs</Link>
        </div>
      </section>

      {/* 4. The plan. */}
      <section id="plan" className={`${card} mt-6 scroll-mt-24`} aria-labelledby="plan-h">
        <h2 id="plan-h" className="h2-sub text-ink">Plan and billing</h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-[0.95rem]">
          <dt className="text-slate">Plan</dt>
          <dd className="text-ink">{acct.billing_status === "none" ? "Free" : acct.billing_status === "canceled" ? `Free (${siteConfig.premium.name} ended)` : acct.plan_gift ? `${siteConfig.premium.name}, free` : `${siteConfig.premium.name}, ${planDescription(acct.plan_interval)}`}</dd>
          <dt className="text-slate">Status</dt>
          <dd className="font-semibold text-ink">{STATUS_TEXT[acct.billing_status]}</dd>
        </dl>
        {planLines(acct).map((l) => <p key={l} className="mt-3 text-[0.95rem] text-ink">{l}</p>)}
        {deleteAtEnd ? <p className="mt-3 text-[0.95rem] text-ink">Your account will be deleted when the plan ends, as you asked (see &ldquo;Delete your account&rdquo; below).</p> : null}
        {!paying ? (
          <p className="mt-3 text-[0.95rem] text-ink">
            {siteConfig.premium.name} sends your matches every day, reminds you before saved vacancies close, and uses AI to check each vacancy&apos;s requirements against your CV.
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!paying && BILLING_LIVE ? (
            hadPlan ? (
              <RestartPlanButton t={acct.manage_token} />
            ) : (
              <RestartPlanButton t={acct.manage_token} label={`Try ${siteConfig.premium.name} free for ${siteConfig.premium.trialDays} days`} gold />
            )
          ) : null}
          {billing ? <PortalButton t={acct.manage_token} /> : null}
        </div>
        {billing ? (
          <p className="mt-3 text-sm text-slate">Payments are handled by Stripe: your receipts and payment emails come from Link, Stripe&apos;s merchant of record service. {CARD_STATEMENT_LINE} &ldquo;Manage billing&rdquo; is where you update your card and see invoices.</p>
        ) : null}
        {paying && acct.paddle_subscription_id && !acct.cancel_at ? (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-slate underline underline-offset-2">Cancel your plan</summary>
            <div className="mt-3 space-y-3">
              <p className="text-slate">You keep your alerts until the end of the period you&apos;ve paid for{acct.billing_status === "trialing" ? " (for a free trial, until it ends)" : ""}, and you aren&apos;t charged again.</p>
              <CancelPlanButton t={acct.manage_token} />
            </div>
          </details>
        ) : null}
      </section>

      {/* 5. All emails. */}
      <section className={`${card} mt-6`} aria-labelledby="unsub-h">
        <h2 id="unsub-h" className="h2-sub text-ink">Emails</h2>
        <div className="mt-2">
          <AccountUnsubscribe t={acct.manage_token} unsubscribed={acct.status === "unsubscribed"} paying={paying} />
        </div>
      </section>

      {/* 6. Deleting the account: kept quiet at the bottom. A running paid plan is canceled first (src/lib/delete-account.ts). */}
      <section className={`${card} mt-6`} aria-labelledby="delete-h">
        <h2 id="delete-h" className="h2-sub text-ink">Delete your account</h2>
        <p className={intro}>
          Deletes your address, your alerts and their names, your saved jobs and the progress you noted on them, your CV and its matches, and your settings.
          {acct.plan_gift && paying ? " Your free plan ends with it." : ""}
        </p>
        <p className="mt-2 text-sm text-slate">
          What stays: {hadTrialBefore(acct) ? <>payment records, kept by Stripe and Link, who sell the plan; </> : null}visit counts, which aren&apos;t linked to you; messages you sent us, without your address
          {hadTrialBefore(acct) ? <>; and, as you&apos;ve had a plan, a coded record (not your address) for 24 months, so the free trial is used once</> : null}.{" "}
          <Link href="/privacy#retention" className="text-accent underline underline-offset-2">Privacy policy</Link>
        </p>
        <AccountNotice area="delete" />
        {deleteAtEnd ? (
          // Asked for: the plan ends without renewing, then the daily job deletes the account (src/lib/delete-account.ts).
          <div className="mt-4 rounded-lg border border-[#f0d9b5] bg-signal-bg p-4 text-[0.95rem] text-ink">
            <p className="font-semibold">
              {planEnds && !isPast(planEnds)
                ? `Your account will be deleted when your plan ends on ${formatDate(planEnds)}.`
                : "Your plan has ended, so your account will be deleted within a day."}
            </p>
            <p className="mt-1">{planEnds && !isPast(planEnds) ? "Your plan won’t renew and nothing more is charged. Until then everything works as now." : "Nothing more is charged."}</p>
            <KeepAccountButton t={acct.manage_token} />
          </div>
        ) : !paidRunning ? (
          <DeleteAccountForm t={acct.manage_token} />
        ) : (
          // A running paid plan can't be deleted at once (Stripe would go on charging): it ends first, then the account goes.
          <>
            <p className="mt-4 rounded-lg bg-mist p-3 text-[0.95rem] text-ink">
              {acct.cancel_at && isPast(acct.cancel_at)
                ? `Your plan ended on ${formatDate(acct.cancel_at)}. You can delete your account here once Stripe confirms the end, usually within a day, or choose below to have it deleted then.`
                : acct.billing_status === "trialing"
                  ? `Your free trial runs${planEnds ? ` until ${formatDate(planEnds)}` : ""}, so your account can't be deleted today. We can ${acct.cancel_at ? "" : "cancel the trial now, so nothing is charged, and "}delete your account when it ends.`
                  : `Your paid plan runs${planEnds ? ` until ${formatDate(planEnds)}` : ""}, so your account can't be deleted today. We can ${acct.cancel_at ? "" : "cancel the plan now, so it doesn't renew, and "}delete your account when it ends.`}
            </p>
            <DeleteWhenPlanEndsForm t={acct.manage_token} endsOn={planEnds ? formatDate(planEnds) : null} canceled={Boolean(acct.cancel_at)} />
          </>
        )}
      </section>

      <div className="mt-8 border-t border-rule pt-5 text-sm text-slate">
        <p>
          Need help? <Link href="/contact" className="font-medium text-accent underline underline-offset-2">Contact us</Link>
          {siteConfig.contactEmail ? <> or email <a href={`mailto:${siteConfig.contactEmail}`} className="font-medium text-accent underline underline-offset-2">{siteConfig.contactEmail}</a></> : null}.
        </p>
        {/* Cuts off every signed-in browser and every older email's link (src/app/account/signout/route.ts). */}
        <form action="/account/signout" method="post" className="mt-3">
          <input type="hidden" name="everywhere" value="1" />
          <input type="hidden" name="t" value={acct.manage_token} />
          <span>Forwarded one of our emails, or signed in on someone else&apos;s device? </span>
          <button type="submit" className="font-medium text-accent underline underline-offset-2 relative before:absolute before:-inset-x-1 before:-inset-y-3 before:content-['']">Sign out on all devices</button>
          <span>. The link in your older emails then stops working; ask for a new one on the Sign in page.</span>
        </form>
      </div>
    </div>
  );
}
