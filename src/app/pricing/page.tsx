import { PremiumCard, premiumItems } from "@/components/premium-card";
import { Testimonials } from "@/components/testimonials";
import type { Metadata } from "next";
import { sharedTitle, shareMetadata } from "@/lib/share-metadata";
import Link from "next/link";
import { AlertExample } from "@/components/alert-example";
import { CoverageLine } from "@/components/coverage-line";
import { coverage, COVERAGE_CAVEAT, oneEmailLine } from "@/lib/coverage";
import { PageHeader } from "@/components/page-header";
import { TrackedLink } from "@/components/tracking";
import { BILLING_LIVE } from "@/lib/billing/live";
import { CARD_STATEMENT_LINE, EARLY_ACCESS_BUTTON, earlyAccessLine, ONE_TRIAL_RULE, TAX_LINE } from "@/lib/early-access-copy";
import { siteConfig } from "@/lib/site";
import { closingWithinWeekShare } from "@/lib/jobs";

export const dynamic = "force-dynamic";

const TITLE = "Pricing — job alerts for international jobs";
const DESCRIPTION = siteConfig.freeWeeklyEmail
  ? `Searching every vacancy is free, and so is a weekly email for all your saved searches. ${siteConfig.premium.name} adds daily alerts, deadline reminders for saved vacancies and AI matching to your CV: ${siteConfig.premium.trialDays}-day free trial, then ${siteConfig.premium.priceSummary}.`
  : `Browsing every vacancy is free. ${siteConfig.premium.name}: new vacancies by email, filtered by keyword, organization and location. ${siteConfig.premium.trialDays}-day free trial, then ${siteConfig.premium.priceSummary}.`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/pricing" },
  ...shareMetadata(sharedTitle(TITLE), DESCRIPTION),
};

function Check() {
  return (
    <svg viewBox="0 0 16 16" className="mt-1 h-4 w-4 shrink-0 text-remote" aria-hidden="true">
      <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default async function PricingPage() {
  const p = siteConfig.premium;
  const [cov, share] = await Promise.all([coverage(), closingWithinWeekShare()]);
  const billingFaq: [string, React.ReactNode][] = BILLING_LIVE
    ? [
        [
          "How does the free trial work?",
          <>Your {p.trialDays} days start today. We&apos;ll email you a link to confirm your address; your alerts start once you confirm. You pay $0 during the trial, and a card is needed to start. If you don&apos;t cancel before your trial ends (we show the date before you start and email you about 3 days ahead), the plan you chose starts automatically. {ONE_TRIAL_RULE}</>,
        ],
        [
          "How do I cancel?",
          <>Sign in to your account, where &quot;Cancel plan&quot; opens Paddle&apos;s page to cancel: <Link href="/account/login" className="text-accent underline">get a sign-in link</Link>, or choose &quot;Manage your alerts&quot; at the bottom of any alert email, then &quot;Email me a link to cancel&quot;. You keep alerts until the end of the period you paid for.</>,
        ],
        [
          "Who handles the payment?",
          <>Paddle.com, our reseller and merchant of record. It handles payment, invoices and tax; we never see your card details. {CARD_STATEMENT_LINE}</>,
        ],
        ["Can I get a refund?", <>Yes. Email us within 14 days of any charge and we&apos;ll refund that charge in full, no questions asked. <Link href="/refunds" className="text-accent underline">Refund policy</Link></>],
      ]
    : [
        ["Is anything charged now?", <>No. {siteConfig.freeWeeklyEmail ? "The weekly email is free, and paid daily alerts aren't open yet." : "Email alerts aren't open yet."} Joining early access is free and needs no card.</>],
        [
          "What happens when alerts open?",
          <>You get one email offering the {p.trialDays}-day free trial. Nothing is charged until you choose a plan ({p.priceSummary}).</>,
        ],
        ["What if you don't launch?", <>We&apos;ll tell you, and delete your address within 30 days.</>],
        ["Can I unsubscribe?", <>Yes, at any time: every email has a one-click unsubscribe link.</>],
      ];
  const quarterly = p.plans.find((x) => "perMonth" in x && x.perMonth);
  const trialLine = `Card required. $0 today. After the ${p.trialDays}-day free trial, ${quarterly?.price ?? ""} every 3 months or ${p.plans[0]?.price ?? ""} a month (the plan you choose), renewing automatically until you cancel. Cancel any time before the trial ends and you pay nothing.`;
  const freeFaq: [string, React.ReactNode][] = siteConfig.freeWeeklyEmail
    ? [
        [
          "What's in the free weekly email?",
          <>
            Every Monday, the past week&apos;s new vacancies for each search you save, or the week&apos;s newest vacancies if you save none. Save as many searches as
            you like: on the jobs page, choose your filters and press &ldquo;Get alerts for this search&rdquo;. If nothing new matches, we don&apos;t send it that week. No
            card is needed, and every email has a one-click unsubscribe. <Link href="/jobs?alert=1#search-alert" className="text-accent underline">Get the weekly email</Link>
          </>,
        ],
        [
          `What does ${p.name} add?`,
          <>Three things. New matches every day instead of once a week, so you see a vacancy up to 6 days sooner. A reminder 3 days before a vacancy you saved closes, unless you&apos;ve marked it applied. And AI matching to your CV: upload it once, and AI checks each vacancy&apos;s requirements against it, telling you what you meet and what&apos;s missing. It uses Anthropic&apos;s Claude, with your agreement, after we remove your name and contact details; Anthropic doesn&apos;t train on it. Search and every filter stay free. While you have {p.name} you get daily alerts instead of the weekly email, not both.</>,
        ],
      ]
    : [];
  const faq: [string, React.ReactNode][] = [
    ...freeFaq,
    ...billingFaq,
    [
      siteConfig.freeWeeklyEmail ? `Will ${p.name} email me every day?` : "Will I get an email every day?",
      <>Only when there is something to tell you: a new match, or a matching vacancy that closes in the next 3 days. If there is neither, we don&apos;t send an email that day.</>,
    ],
    [
      "Where do the listings come from?",
      <>From public job feeds. Every listing links to the employer&apos;s own website, where you apply. We never charge anyone to apply for a job.</>,
    ],
    ["Do you list every vacancy?", <>No. {COVERAGE_CAVEAT}</>],
    ["Are you part of the UN?", <>No. {siteConfig.name} is independent and not affiliated with the United Nations, the EU or any employer listed.</>],
  ];

  return (
    <>
      <PageHeader
        width="max-w-4xl"
        title={siteConfig.freeWeeklyEmail ? "Apply early, to the vacancies that fit you." : "Plans and pricing"}
        crumbs={[{ href: "/", label: "Home" }, { href: "/pricing", label: "Pricing" }]}
        intro={
          siteConfig.freeWeeklyEmail
            ? `${share ? `${share} vacancies close within a week of being posted. ` : ""}Search and every filter are free, with a weekly email for your saved searches. ${p.name}${BILLING_LIVE ? "" : ", launching soon,"} searches for you: new matches every day, a reminder before vacancies you saved close, and AI that checks each vacancy's requirements against your CV.`
            : `Every vacancy, search and filter is free. Paid email alerts${BILLING_LIVE ? "" : ", launching soon,"} bring new matches to your inbox so you don't have to keep checking.`
        }
      >
        {siteConfig.freeWeeklyEmail && BILLING_LIVE ? (
          // Both ways in on the first screen: the trial, and the free email for those who don't want a card on file.
          <div data-premium-promo="" className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <TrackedLink href="/pricing/trial" event="premium_cta_click" source="pricing-hero" className="inline-flex min-h-11 items-center rounded-[10px] bg-highlight px-5 font-bold text-ink no-underline shadow-[inset_0_-2px_0_rgb(11_31_58/0.16)] hover:brightness-95">
              Start {p.trialDays}-day free trial
            </TrackedLink>
            <Link href="/jobs?alert=1#search-alert" className="font-semibold text-accent underline underline-offset-2">Prefer free? Get the weekly email, no card needed</Link>
          </div>
        ) : null}
      </PageHeader>
      <div className="mx-auto max-w-4xl px-4 pt-8 max-sm:hidden sm:px-6">
        <CoverageLine />
      </div>
      {/* The free plan on the left on wide screens, daily alerts on the right; on phones daily alerts come first. */}
      <div className="mx-auto grid max-w-4xl gap-6 px-4 py-12 sm:px-6 md:grid-cols-2">

        {BILLING_LIVE ? (
          <PremiumCard
            size="lg"
            headingId="plan-premium"
            className="md:order-2"
            memberView
            badge={`${p.trialDays} days free`}
            items={[
              ...premiumItems({ every: p.features[0], reminder: p.features[1], cv: p.features[2] }),
              ...(siteConfig.freeWeeklyEmail ? [{ icon: "plus" as const, text: <span className="text-[#c9d7f5]">Everything in Free, with daily alerts in place of the weekly email</span> }] : []),
            ]}
            extra={
              // Plain price text: the plan is chosen at the trial form, not here.
              <dl className="mt-6 space-y-3 border-t border-white/15 pt-5">
                {[...p.plans].reverse().map((plan) => (
                  <div key={plan.label}>
                    <dt className="text-sm font-medium text-[#c9d7f5]">
                      {plan.label}
                      {plan.note ? (
                        <span className="mt-1 block w-fit rounded-full bg-[#d8f5e3] px-2 py-0.5 text-xs font-semibold text-[#0f5132] sm:ml-2 sm:mt-0 sm:inline-block">Best value: {plan.note.toLowerCase()}</span>
                      ) : null}
                    </dt>
                    <dd className="mt-0.5">
                      <span className="font-display text-3xl font-semibold">{plan.price}</span>{" "}
                      <span className="text-[#c9d7f5]">{plan.per === "month" ? "a month" : `for ${plan.per}`}</span>
                      {"perMonth" in plan && plan.perMonth ? <span className="block text-sm text-[#c9d7f5]">That&apos;s {plan.perMonth} a month.</span> : null}
                    </dd>
                  </div>
                ))}
              </dl>
            }
            cta={{ href: "/pricing/trial", source: "pricing", label: `Start ${p.trialDays}-day free trial` }}
            footnote={trialLine}
          />
        ) : (
          <section className="flex flex-col rounded-2xl border-2 border-brand bg-candy-soft p-7 md:order-2" aria-labelledby="plan-premium">
            <div className="flex items-center justify-between gap-3">
              <h2 id="plan-premium" className="text-2xl font-semibold leading-tight text-ink">{p.name}</h2>
              <span className="rounded-full bg-paper px-2.5 py-0.5 text-xs font-semibold text-ink">Launching soon</span>
            </div>
            <ul className="mt-4 space-y-3 text-ink">
              {p.features.map((f, i) => (
                <li key={f} className={`flex gap-2.5 ${i === 0 ? "font-semibold" : ""}`}><Check />{f}</li>
              ))}
            </ul>
            <TrackedLink href="/pricing/trial" event="premium_cta_click" source="pricing" className="mt-8 rounded-lg bg-highlight px-5 py-3 text-center font-bold text-ink shadow-[inset_0_-2px_0_rgb(11_31_58/0.16)] hover:brightness-95">
              {EARLY_ACCESS_BUTTON}
            </TrackedLink>
            <p className="mt-3 text-sm text-slate">{earlyAccessLine()}</p>
          </section>
        )}
        <section className="flex flex-col self-start rounded-2xl border border-rule p-7 md:order-1" aria-labelledby="plan-free">
          <h2 id="plan-free" className="font-display text-[2.25rem] font-bold leading-tight text-ink">Free</h2>
          <p className="mt-2"><span className="font-display text-4xl font-semibold text-ink">$0</span></p>
          <ul className="mt-6 space-y-3 text-ink">
            {[
              "Every vacancy, search and filter",
              "Save as many searches as you like",
              ...(siteConfig.freeWeeklyEmail ? ["A weekly email with their new matches, every Monday"] : []),
            ].map((f) => (
              <li key={f} className="flex gap-2.5"><Check />{f}</li>
            ))}
          </ul>
          <Link href={siteConfig.freeWeeklyEmail ? "/jobs?alert=1#search-alert" : "/jobs"} className="mt-8 rounded-lg border-2 border-brand bg-paper px-5 py-3 text-center font-semibold text-brand hover:bg-mist">
            {siteConfig.freeWeeklyEmail ? "Get the free weekly email" : "Browse jobs"}
          </Link>
        </section>
      </div>

      <div className="mx-auto grid max-w-4xl gap-8 px-4 sm:px-6 md:grid-cols-[1fr_1.35fr]">
        <section aria-labelledby="why-heading">
          <h2 id="why-heading" className="text-xl font-semibold text-ink">Why alerts help</h2>
          {/* Each line checked against the code: the organization count is computed (src/lib/coverage.ts), the 3-day section is
              closingSoonForAlert (src/lib/jobs.ts), local-only posts are the hidelocal filter, and copies of one vacancy on several
              sites are merged by the import (fingerprint in src/lib/feeds/extract.ts and sync.ts). */}
          <ul className="mt-3 space-y-2.5 leading-relaxed text-ink">
            {[
              oneEmailLine(cov),
              `${siteConfig.freeWeeklyEmail ? `${p.name} alerts also list` : "Each alert also lists"} matching vacancies that close in the next 3 days, once each.`,
              "A search can leave out local-only posts: those usually open only to nationals or residents of the duty-station country.",
              "When we find the same vacancy on more than one site, we list it once (matched by organization and vacancy number, or by title, place and closing date).",
            ].map((line) => (
              <li key={line} className="flex gap-2.5"><Check />{line}</li>
            ))}
          </ul>
        </section>
        <AlertExample />
      </div>

      <Testimonials className="mx-auto max-w-4xl px-4 pt-12 sm:px-6" />

      <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6" aria-labelledby="faq-heading">
        <h2 id="faq-heading" className="text-xl font-semibold text-ink">Questions</h2>
        <dl className="mt-4 divide-y divide-rule border-y border-rule">
          {faq.map(([q, a]) => (
            <div key={q} className="py-4">
              <dt className="font-semibold text-ink">{q}</dt>
              <dd className="mt-1 leading-relaxed text-ink">{a}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 text-sm text-slate">
          {BILLING_LIVE ? TAX_LINE : "Prices in US dollars."} {siteConfig.name} is run by {siteConfig.operator.name}.{" "}
          {BILLING_LIVE ? <><Link href="/refunds" className="text-accent underline">Refunds</Link> · </> : null}
          <Link href="/terms" className="text-accent underline">Terms</Link> · <Link href="/privacy" className="text-accent underline">Privacy</Link>
        </p>
      </section>
    </>
  );
}
