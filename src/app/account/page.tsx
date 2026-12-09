import type { Metadata } from "next";
import Link from "next/link";
import { AccountUnsubscribe, AddSearchForm, CancelPlanButton, FrequencyForm, PortalButton, RemoveSearchButton, RestartPlanButton } from "@/components/account-forms";
import { ALL_CATEGORIES } from "@/config/categories";
import { COUNTRIES } from "@/config/countries";
import { AiMatchingForm, CvDeleteButton, CvUploadForm } from "@/components/cv-forms";
import { ForgetAccount } from "@/components/forget-account";
import { RememberPremium } from "@/components/premium-member";
import { OrgFields, WhereFields, type FacetData } from "@/components/search-forms";
import { GRADE_GROUPS, LANGUAGES } from "@/config/regions";
import { findByManageToken, type Account } from "@/lib/account";
import { BILLING_LIVE } from "@/lib/billing/live";
import { hadTrialBefore, LIVE_STATUSES } from "@/lib/billing/subscriptions";
import { trialUsedElsewhere } from "@/lib/billing/trial-markers";
import { planDescription } from "@/lib/early-access-copy";
import { alertOrganizations, countryFacets, cvMatchedJobs, EDUCATION_OPTIONS, EXPERIENCE_BANDS, JOB_TYPES, regionFacets } from "@/lib/jobs";
import { getCv } from "@/lib/matching/cv";
import { describeFacts } from "@/lib/matching/facts";
import { GOOD, matchLabel } from "@/lib/matching/score";
import { listSavedSearches, searchLimit } from "@/lib/saved-searches";
import { formatDate, jobPath, siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

// Private page: never indexed (the X-Robots-Tag header in next.config.ts says the same) and never tracked (see isPrivatePath).
// The account link (?t=) is in the address, so no referrer goes to any other site. The token stays in the
// address: the account forms refresh this page, which reads it from there.
export const metadata: Metadata = { title: "Your account", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { searchParams: Promise<{ t?: string | string[] }> };

const STATUS_TEXT: Record<Account["billing_status"], string> = {
  none: "No plan",
  trialing: "Free trial",
  active: "Active",
  past_due: "Payment overdue",
  paused: "Paused",
  canceled: "Canceled",
};

function planLines(a: Account): string[] {
  const lines: string[] = [];
  if (a.plan_gift && a.billing_status === "active") {
    lines.push("Your daily alerts are free: nothing is charged, now or later.");
  } else if (a.billing_status === "trialing" && a.trial_ends_at) {
    lines.push(a.cancel_at ? `Your trial ends on ${formatDate(a.trial_ends_at)} and won't renew. Nothing more will be charged.` : `Your free trial ends on ${formatDate(a.trial_ends_at)}. Your first payment is taken then unless you cancel before.`);
  } else if (a.billing_status === "active" && a.current_period_end) {
    lines.push(a.cancel_at ? `Canceled: your plan stays on until ${formatDate(a.cancel_at)} and won't renew.` : `Renews on ${formatDate(a.current_period_end)}.`);
  } else if (a.billing_status === "past_due") {
    lines.push("Your last payment didn't go through, so alerts are on hold. Update your card under “Manage billing” to restart them.");
  } else if (a.billing_status === "paused") {
    lines.push("Your plan is paused, so alerts are on hold.");
  } else if (a.billing_status === "canceled") {
    lines.push(a.canceled_at ? `Your plan ended on ${formatDate(a.canceled_at)}. No more alerts are sent.` : "Your plan has ended. No more alerts are sent.");
  }
  return lines;
}

export default async function AccountPage({ searchParams }: Props) {
  const t = (await searchParams).t ?? "";
  const acct = await findByManageToken(t);
  if (!acct) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 sm:px-6">
        <ForgetAccount />
        <h1 className="text-[2rem] font-semibold text-ink">Your account</h1>
        <p className="mt-3 text-lg text-slate">This account link isn&apos;t valid, or a newer one was emailed since. Use the link in any of our emails, or ask for a new one.</p>
        <p className="mt-6">
          <Link href="/account/login" className="rounded-lg bg-brand px-5 py-3 font-semibold text-white hover:bg-accent">Email me my account link</Link>
        </p>
      </div>
    );
  }

  const searches = await listSavedSearches(acct.id);
  // One free trial per email address: only an address that never had a plan is offered it.
  const hadPlan = hadTrialBefore(acct, await trialUsedElsewhere(acct.email, acct.id));
  const alertsOn = acct.billing_status === "trialing" || acct.billing_status === "active";
  const paying = LIVE_STATUSES.includes(acct.billing_status);
  const limit = searchLimit();
  // Billing (Paddle's portal) once there is a Paddle customer or subscription; the customer is checked against this address before it opens.
  const billing = Boolean(acct.paddle_customer_id || acct.paddle_subscription_id);
  // The free weekly email goes only to confirmed addresses without a plan.
  const weekly = siteConfig.freeWeeklyEmail && !paying && acct.weekly_email && acct.status === "confirmed";
  // The Organization and Where pickers of the alert sign-up (several of each), every country offered.
  const [orgs, openCountries, regions] = await Promise.all([alertOrganizations().catch(() => []), countryFacets(false).catch(() => []), regionFacets(false).catch(() => [])]);
  const openCount = new Map(openCountries.map((c) => [c.slug, c.count]));
  // The CV and its best matches (Premium).
  const cv = paying ? await getCv(acct.id).catch(() => null) : null;
  const topMatches = cv?.matched_at ? await cvMatchedJobs(acct.id, { limit: 3, minScore: GOOD }).catch(() => []) : [];
  const matchesUrl = `/account/matches?t=${encodeURIComponent(acct.manage_token)}`;
  const facets: FacetData = {
    orgs: orgs.map((o) => ({ slug: o.slug, name: o.name, count: o.count })),
    countries: [...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ slug: c.slug, name: c.name, count: openCount.get(c.slug) ?? 0 })),
    regions, categories: [], grades: [],
  };
  const card = "rounded-xl border border-rule bg-paper p-6";

  const how = acct.frequency === "weekly" ? "Weekly" : "Daily";
  const summary = paying
    ? !alertsOn ? "Your alerts are on hold: see Plan and billing below."
      : searches.length ? `${how} alerts are on for your ${searches.length === 1 ? "saved search" : `${searches.length} saved searches`}.`
      : `${how} alerts are on, but you have no saved search yet: add one below.`
    : weekly ? "You get the free weekly email on Mondays." : "No alerts are being sent.";
  const addForm = (
    <AddSearchForm
      t={acct.manage_token}
      placeFields={<>
        <OrgFields facets={facets} filters={{}} idPrefix="add" counts={false} />
        <OrgFields facets={facets} filters={{}} idPrefix="add" counts={false} exclude />
        <WhereFields facets={facets} filters={{}} idPrefix="add" counts={false} placeholder="Anywhere: type a country or region" />
      </>}
      categories={ALL_CATEGORIES.map((c) => ({ value: c.slug, label: c.name }))}
      grades={GRADE_GROUPS.map((g) => ({ value: g.value, label: g.name }))}
      types={JOB_TYPES.map((x) => ({ value: x, label: x }))}
      langs={LANGUAGES.map((l) => ({ value: l, label: l }))}
      exps={EXPERIENCE_BANDS.map((b) => ({ value: b.value, label: b.name }))}
      edus={EDUCATION_OPTIONS.map((o) => ({ value: o.value, label: o.name }))}
    />
  );

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <RememberPremium premium={alertsOn} />
      <h1 className="text-[2rem] font-semibold text-ink">Your account</h1>
      <p className="mt-1 text-slate">{acct.email}</p>
      <p className="mt-4 rounded-lg bg-mist px-4 py-3 text-[0.95rem] text-ink">{summary}</p>

      {/* 1. What we send: the searches, how often, and adding one. */}
      <section className={`${card} mt-6`} aria-labelledby="searches-h">
        <h2 id="searches-h" className="text-lg font-semibold text-ink">Your job alerts</h2>
        <p className="mt-1 text-[0.95rem] text-slate">
          {paying ? (
            <>
              Each email lists the new vacancies matching any of these searches, and matching ones closing in the next 3 days.
              {alertsOn ? "" : " Alerts are sent only while your plan is in trial or active."}
            </>
          ) : weekly ? (
            <>
              Your free weekly email lists the past week&apos;s new matches for each of these searches, on Mondays.
            </>
          ) : (
            <>
              Save searches here, or with &ldquo;Get alerts for this search&rdquo; on the jobs page.
              {siteConfig.freeWeeklyEmail ? " Their new matches come in a free email every Monday." : null}
            </>
          )}
        </p>

        {paying ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-[0.95rem] font-medium text-ink">Send me an email</span>
            <FrequencyForm t={acct.manage_token} current={acct.frequency} />
          </div>
        ) : null}

        {searches.length ? (
          <ul className="mt-5 divide-y divide-rule border-y border-rule">
            {searches.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{s.label || "All new vacancies"}</p>
                  <p className="text-sm text-slate">
                    {s.last_sent_at ? `Last alert ${formatDate(s.last_sent_at)}` : "No alert sent yet"}
                    {" · "}
                    <Link href={s.search ? `/jobs?${s.search}` : "/jobs"} className="text-accent underline underline-offset-2">See matching jobs</Link>
                  </p>
                </div>
                <RemoveSearchButton t={acct.manage_token} id={s.id} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-5 rounded-lg bg-signal-bg p-3 text-[0.95rem] text-ink">
            {weekly ? "You have no saved search, so your weekly email lists the week's newest vacancies. Add one below to narrow it." : "You have no saved searches yet, so no alerts are sent. Add one below."}
          </p>
        )}

        {searches.length < limit ? (
          searches.length ? (
            <details className="mt-6 [&[open]>summary]:mb-4">
              <summary className="inline-flex cursor-pointer items-center rounded-lg border border-rule px-4 py-2 text-sm font-semibold text-ink hover:border-accent hover:text-accent">Add another search</summary>
              {addForm}
            </details>
          ) : (
            <div className="mt-6">
              <h3 className="mb-3 font-semibold text-ink">Add a search</h3>
              {addForm}
            </div>
          )
        ) : (
          <p className="mt-4 text-sm text-slate">You have {limit} saved searches, the most an account can keep. Remove one to add another.</p>
        )}
      </section>

      {/* 2. The CV (Premium). */}
      <section className={`${card} mt-6`} aria-labelledby="cv-h">
        <h2 id="cv-h" className="text-lg font-semibold text-ink">Vacancies that fit your CV</h2>
        {!paying ? (
          <p className="mt-1 text-[0.95rem] text-slate">
            With {siteConfig.premium.name}, add your CV and we rank every open vacancy against it, showing what fits and what&apos;s missing.
            {BILLING_LIVE ? " Start it under Plan and billing below." : null}
          </p>
        ) : !cv ? (
          <>
            <p className="mt-1 text-[0.95rem] text-slate">
              Add your CV and we rank every open vacancy against it, with what fits and what&apos;s missing. The best new ones come in your alerts.
            </p>
            <CvUploadForm t={acct.manage_token} askAi />
          </>
        ) : (
          <>
            <p className="mt-1 text-[0.95rem] text-ink">
              {cv.file_name ? <>Your CV, <span className="font-medium">{cv.file_name}</span>, saved {formatDate(cv.updated_at)}.</> : <>Your CV, saved {formatDate(cv.updated_at)}.</>}
              {describeFacts(cv.facts) ? <span className="text-slate"> We read: {describeFacts(cv.facts)}.</span> : null}
            </p>
            <AiMatchingForm t={acct.manage_token} on={Boolean(cv.ai_consent_at)} />
            {!cv.ai_consent_at ? null : !cv.matched_at || cv.matched_at < cv.updated_at ? (
              <p className="mt-3 rounded-lg bg-remote-bg p-3 text-[0.95rem] text-ink">Your CV is being matched against every open vacancy. The list is ready within about two hours.</p>
            ) : topMatches.length ? (
              <ul className="mt-4 divide-y divide-rule border-y border-rule">
                {topMatches.map((j) => (
                  <li key={j.id} className="py-2.5">
                    <Link href={jobPath(j)} className="font-medium text-ink hover:text-accent">{j.title}</Link>
                    <p className="text-sm text-slate">{j.org_name ?? ""}{j.org_name ? " · " : ""}{matchLabel(j.match_score)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[0.95rem] text-slate">No open vacancy fits your CV well right now. New vacancies are matched every few hours.</p>
            )}
            {cv.ai_consent_at && cv.matched_at && cv.matched_at >= cv.updated_at ? (
              <p className="mt-4"><Link href={matchesUrl} className="inline-flex rounded-lg bg-brand px-5 py-2.5 text-[0.95rem] font-semibold text-white hover:bg-accent">See all your matches</Link></p>
            ) : null}
            <details className="mt-5 [&[open]>summary]:mb-1">
              <summary className="cursor-pointer text-sm text-accent underline underline-offset-2">Replace or delete your CV</summary>
              <CvUploadForm t={acct.manage_token} replacing askAi={!cv.ai_consent_at} />
              <div className="mt-4"><CvDeleteButton t={acct.manage_token} /></div>
            </details>
          </>
        )}
        {paying ? (
          <p className="mt-4 text-sm text-slate">
            We keep only your CV&apos;s text, never the file, and never show it to employers. For matching, Anthropic&apos;s Claude reads it without your name and
            contact details, and doesn&apos;t use it to train its models. Delete it at any time.
          </p>
        ) : null}
      </section>

      {/* 3. The plan. */}
      <section className={`${card} mt-6`} aria-labelledby="plan-h">
        <h2 id="plan-h" className="text-lg font-semibold text-ink">Plan and billing</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-[0.95rem] sm:grid-cols-[auto_1fr]">
          <dt className="text-slate">Plan</dt>
          <dd className="text-ink">{acct.billing_status === "none" ? "None yet" : acct.plan_gift ? `${siteConfig.premium.name}, free` : `${siteConfig.premium.name}, ${planDescription(acct.plan_interval)}`}</dd>
          <dt className="text-slate">Status</dt>
          <dd className="font-semibold text-ink">{STATUS_TEXT[acct.billing_status]}</dd>
        </dl>
        {planLines(acct).map((l) => <p key={l} className="mt-3 text-[0.95rem] text-ink">{l}</p>)}
        {weekly ? (
          <p className="mt-3 text-[0.95rem] text-ink">
            {siteConfig.premium.name} sends your matches every day instead of weekly, reminds you before each closing date, and uses AI to rank vacancies against your CV.
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!paying && BILLING_LIVE ? (
            hadPlan ? (
              <RestartPlanButton t={acct.manage_token} />
            ) : (
              <RestartPlanButton t={acct.manage_token} label={`Start your ${siteConfig.premium.trialDays}-day free trial`} />
            )
          ) : null}
          {billing ? <PortalButton t={acct.manage_token} /> : null}
        </div>
        {billing ? (
          <p className="mt-3 text-sm text-slate">
            Payments are handled by Paddle, our reseller: &ldquo;Manage billing&rdquo; is where you update your card and see invoices.
          </p>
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

      {/* 4. All emails. */}
      <section className={`${card} mt-6`} aria-labelledby="unsub-h">
        <h2 id="unsub-h" className="text-lg font-semibold text-ink">Emails</h2>
        <div className="mt-2">
          <AccountUnsubscribe t={acct.manage_token} unsubscribed={acct.status === "unsubscribed"} paying={paying} />
        </div>
      </section>

      <p className="mt-6 text-[0.95rem] text-ink">
        Need help or missing something? <Link href="/feedback" className="font-medium text-accent underline underline-offset-2">Tell us</Link>
        {siteConfig.contactEmail ? <> or email <a href={`mailto:${siteConfig.contactEmail}`} className="font-medium text-accent underline underline-offset-2">{siteConfig.contactEmail}</a></> : null}.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-5">
        <p className="text-sm text-slate">Keep this page&apos;s address private: anyone with it can change your alerts.</p>
        {/* This browser remembers the account (src/lib/account-session.ts) until signed out here. */}
        <form action="/account/signout" method="post">
          <button type="submit" className="min-h-11 rounded-lg border border-rule bg-paper px-4 text-sm font-semibold text-ink hover:bg-mist">Sign out of this browser</button>
        </form>
      </div>
    </div>
  );
}
