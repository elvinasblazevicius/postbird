import type { Metadata } from "next";
import Link from "next/link";
import { AlertExample } from "@/components/alert-example";
import { WatchFields } from "@/components/alert-watch-step";
import { FollowsLabel } from "@/components/follows-label";
import { CoverageLine } from "@/components/coverage-line";
import { HeroFlagRibbon } from "@/components/hero-countries";
import { PageHeader } from "@/components/page-header";
import { PremiumInterestForm } from "@/components/token-forms";
import { BILLING_LIVE } from "@/lib/billing/live";
import { planFromQuery } from "@/lib/early-access-copy";
import { employersPhrase, euListingsOpen } from "@/lib/eu-claim";
import { getJob } from "@/lib/jobs";
import { describeSearch, searchFromAlertStep } from "@/lib/saved-searches";
import { INDEPENDENCE_NOTE, siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";

/** The description names the EU only while EU institutions have open vacancies here (see src/lib/eu-claim.ts). */
export async function generateMetadata(): Promise<Metadata> {
  const employers = employersPhrase(await euListingsOpen());
  return {
    title: BILLING_LIVE ? `${siteConfig.premium.name}: free trial` : `${siteConfig.premium.name}: early access`,
    description: BILLING_LIVE
      ? `Start a ${siteConfig.premium.trialDays}-day free trial of ${siteConfig.name} ${siteConfig.premium.name}: new ${employers} vacancies for your searches every day, deadline reminders for saved vacancies and AI matching to your CV. Then ${siteConfig.premium.priceSummary}; cancel any time.`
      : `Join early access to ${siteConfig.name} ${siteConfig.premium.name}: new ${employers} vacancies for your searches every day, by email. Nothing is charged now.`,
    // Kept out of search indexes, so no canonical: one would contradict the noindex.
    robots: { index: false, follow: true },
  };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * The visitor clicked an email-alert button. While billing is off (concept
 * test) we say plainly that alerts aren't open yet and record their interest
 * (and what they wanted). Once billing is live this starts the free trial.
 */
export default async function TrialPage({ searchParams }: Props) {
  const p = siteConfig.premium;
  const sp = await searchParams;
  const search = searchFromAlertStep(sp);
  const searchLabel = search ? await describeSearch(search) : null;
  // "Start over with other keywords" from a carried search: the page shows the empty keyword field again, and the sign-up still counts as from a search.
  const restart = sp.restart === "search";
  const remind = typeof sp.remind === "string" ? sp.remind : "";
  const remindId = /^\d{1,12}$/.test(remind) ? Number(remind) : null;
  const remindJob = remindId ? await getJob(remindId) : null;
  // The plan chosen on /pricing, preselected in the form (and kept when the visitor starts over with other keywords).
  const plan = planFromQuery(sp.plan);

  return (
    <>
      {/* The heading in the same centred column as the form below, so the page reads as one column, not two. */}
      <PageHeader
        tone={BILLING_LIVE ? "blue" : "light"}
        art={BILLING_LIVE ? <HeroFlagRibbon /> : undefined}
        compact={BILLING_LIVE}
        title={BILLING_LIVE ? `Start your ${p.trialDays}-day free trial` : `${p.name} launches soon`}
        crumbs={[{ href: "/", label: "Home" }, { href: "/pricing", label: "Pricing" }, { href: "/pricing/trial", label: BILLING_LIVE ? "Free trial" : "Early access" }]}
        intro={
          BILLING_LIVE ? (
            <>
              New matching vacancies by email every day, a reminder before vacancies you saved close, AI matching to your CV, and no ads while you&apos;re
              signed in. {p.trialDays} days free, then {p.priceSummary}.
            </>
          ) : (
          <>
            {p.name} isn&apos;t open yet: we&apos;re checking whether enough people want it before we build billing. Join early access and
            you&apos;ll get one email offering the {p.trialDays}-day free trial when it opens. If we decide not to launch, we&apos;ll tell you
            and delete your address. No card, nothing charged now.
          </>
          )
        }
        note={BILLING_LIVE ? INDEPENDENCE_NOTE : undefined}
      />
      {/* Wide screens: the form, with the real example email on a phone beside it; phones: the example after the form. */}
      <div className="wrap py-6 sm:py-12 lg:grid lg:grid-cols-[minmax(0,46rem)_340px] lg:justify-between lg:gap-14">
      <div>
        <CoverageLine className="mb-6 max-sm:hidden" />
        {BILLING_LIVE ? (
          // Phones: the header's intro is hidden (compact), so the offer in one line, with the form right below.
          <p className="mb-5 text-[0.95rem] text-ink sm:hidden">
            Be among the first to apply: new matches every day, a reminder before vacancies you saved close, AI matching to your CV, and no ads when signed in. {p.trialDays} days free.
          </p>
        ) : null}
        {remindJob ? (
          <div className="mb-6 rounded-xl border border-rule bg-candy-soft p-4 text-ink">
            <p>
              <span className="font-semibold">Deadline reminder for:</span> {remindJob.title}
              {remindJob.org_name ? ` (${remindJob.org_name})` : ""}
            </p>
            <p className="mt-2 text-[0.95rem]">
              Save it with {p.name}, and we email you 3 days before it closes. Or, to be sure you don&apos;t miss it,{" "}
              <a href={`/api/calendar/${remindJob.id}`} rel="nofollow" className="font-semibold text-accent underline">add the deadline to your calendar</a>.
            </p>
          </div>
        ) : null}
        {/* Without JavaScript the form can't be sent and the card checkout can't open: say so. */}
        {BILLING_LIVE ? <noscript>
          <p className="mb-4 rounded-xl border border-rule bg-candy-soft p-4 text-[0.95rem] text-ink">
            Starting the free trial needs JavaScript: the card checkout runs in your browser. Turn JavaScript on
            {siteConfig.freeWeeklyEmail ? (
              <>
                , or{" "}
                <a href={`/jobs?${search ? `${search}&` : ""}alert=1#search-alert`} className="font-semibold text-accent underline">get the free weekly email</a>, which works without it.
              </>
            ) : "."}
          </p>
        </noscript> : null}
        <div id="alert-signup" className="scroll-mt-24">
          <PremiumInterestForm
            source={search || restart ? "search-alert" : remindJob ? "deadline-reminder" : "pricing"}
            search={search ?? undefined}
            remindJobId={remindJob ? remindJob.id : undefined}
            plan={plan}
            watch={
              // Only the keywords here (fewer steps before the trial): a search the visitor came from is kept
              // instead, and more searches (organization, place, grade) are added on the account page.
              searchLabel ? (
                <p className="rounded-xl border border-sky-rule bg-sky-wash px-4 py-3 text-[0.95rem] text-ink">
                  Your daily alerts will follow your search: <strong>{searchLabel}</strong>. You can add more searches after signing up.{" "}
                  <a href={`/pricing/trial?restart=search${plan ? `&plan=${plan}` : ""}#alert-signup`} className="font-medium text-accent underline underline-offset-2">Start over with other keywords</a>
                </p>
              ) : (
                // Open and optional, above the plans: without keywords the daily email carries every new vacancy
                // (well over a hundred a day), so the choice is in view rather than behind a link.
                <div>
                  <WatchFields part="keywords" search={null} searchLabel={null} keywordsLabel="What jobs do you want?" keywordsPlaceholder="e.g. data analyst, procurement" />
                  <p id="watch-q-hint" className="mt-1.5 text-sm text-slate">Job titles or skills, separated by commas. You&apos;ll get vacancies that match any of them. Leave empty to get every new vacancy. You can change this later.</p>
                  {/* Not shown: it keeps the example email's "your emails will follow…" note in step with the field. */}
                  <span hidden><FollowsLabel initial="all new vacancies" /></span>
                </div>
              )
            }
          />
        </div>
        {siteConfig.freeWeeklyEmail ? (
          <p className="mt-6 rounded-xl border border-rule p-4 text-[0.95rem] text-ink">
            Once a week is enough?{" "}
            <Link href={`/jobs?${search ? `${search}&` : ""}alert=1#search-alert`} className="font-semibold text-accent underline">
              Get the free weekly email
            </Link>{" "}
            instead. No card needed.
          </p>
        ) : null}
      </div>
        <aside className="mt-12 lg:mt-0">
          <div className="lg:sticky lg:top-24">
            <AlertExample heading="What a daily alert looks like" search={search} variant="side" />
          </div>
        </aside>
      </div>
    </>
  );
}
