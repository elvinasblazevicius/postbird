import { PremiumCard, premiumItems } from "@/components/premium-card";
import { PlanTiles, PlanTrialLink } from "@/components/plan-pick";
import { Testimonials } from "@/components/testimonials";
import type { Metadata } from "next";
import { sharedTitle, shareMetadata } from "@/lib/share-metadata";
import Link from "next/link";
import { AlertExample } from "@/components/alert-example";
import { coverage, COVERAGE_CAVEAT, oneEmailLine } from "@/lib/coverage";
import { Breadcrumbs } from "@/components/page-header";
import { TrackedLink } from "@/components/tracking";
import { BILLING_LIVE } from "@/lib/billing/live";
import { CARD_STATEMENT_LINE, EARLY_ACCESS_BUTTON, earlyAccessLine, ONE_TRIAL_RULE, TAX_LINE, UNCONFIRMED_CANCEL_DAYS } from "@/lib/early-access-copy";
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
          <>Your {p.trialDays} days start today. We&apos;ll email you a link to confirm your address; your alerts start once you confirm (a trial still unconfirmed {UNCONFIRMED_CANCEL_DAYS} days before it ends is canceled, and nothing is charged). You pay $0 during the trial, and a card is needed to start. If you don&apos;t cancel before your trial ends (we show the date before you start and email you about 3 days ahead), the plan you chose starts automatically. {ONE_TRIAL_RULE}</>,
        ],
        [
          "How do I cancel?",
          <>Sign in to your account, where &quot;Cancel plan&quot; opens Stripe&apos;s page to cancel: <Link href="/account/login" className="text-accent underline">get a sign-in link</Link>, or choose &quot;Manage your alerts&quot; at the bottom of any alert email, then &quot;Email me a link to cancel&quot;. You keep alerts until the end of the period you paid for.</>,
        ],
        [
          "Who handles the payment?",
          <>Stripe. Your plan is &ldquo;Sold through Link&rdquo;: Link, Stripe&apos;s merchant of record service, handles payment, invoices and, where it applies, tax, and sends your receipts; we never see your card details. {CARD_STATEMENT_LINE}</>,
        ],
        ["Can I get a refund?", <>Yes. Email us within 14 days of any charge and we&apos;ll refund that charge in full, no questions asked. A refund also cancels your plan, so your alerts stop, unless you ask us to keep it running. <Link href="/refunds" className="text-accent underline">Refund policy</Link></>],
      ]
    : [
        ["Is anything charged now?", <>No. {siteConfig.freeWeeklyEmail ? "The weekly email is free, and paid daily alerts aren't open yet." : "Email alerts aren't open yet."} Joining early access is free and needs no card.</>],
        [
          "What happens when alerts open?",
          <>You get one email offering the {p.trialDays}-day free trial. Nothing is charged until you choose a plan ({p.priceSummary}).</>,
        ],
        ["What if you don't launch?", <>We&apos;ll tell you, and delete your address within 30 days.</>],
        ["Can I unsubscribe?", <>Yes, at any time: every alert email has a one-click unsubscribe link.</>],
      ];
  const quarterly = p.plans.find((x) => "perMonth" in x && x.perMonth);
  const trialLine = `Card required. $0 today. After the ${p.trialDays}-day free trial, ${quarterly?.price ?? ""} every 3 months or ${p.plans[0]?.price ?? ""} a month (the plan you choose), renewing automatically until you cancel. Cancel any time before the trial ends and you pay nothing.`;
  const freeFaq: [string, React.ReactNode][] = siteConfig.freeWeeklyEmail
    ? [
        [
          "What's in the free weekly email?",
          <>
            A first email when you confirm (the past week&apos;s open vacancies for your search, if any), then every Monday the past week&apos;s new vacancies for each search you save, or the week&apos;s newest vacancies if you save none. Save as many searches as
            you like: on the jobs page, choose your filters and press &ldquo;Email me new jobs for this search&rdquo;. If nothing new matches, we don&apos;t send it that week. No
            card is needed, and every email has a one-click unsubscribe. <Link href="/jobs?alert=1#search-alert" className="text-accent underline">Get the weekly email</Link>
          </>,
        ],
        ...(BILLING_LIVE
          ? [[
              "What is the free CV check?",
              <>One check for each free subscriber. Confirm the weekly email, then add your CV on your account page: AI compares it with the open vacancies for your saved searches and shows the 3 that fit best, with what you meet and what&apos;s missing. It uses Anthropic&apos;s Claude, with your agreement, after we remove your name and contact details. Free checks are limited each day, so yours may wait a day. We delete your CV 30 days after you add it unless you start {p.name}.</>,
            ] as [string, React.ReactNode]]
          : []),
        [
          `What does ${p.name} add?`,
          <>Four things. New matches every day instead of once a week, so you see a vacancy up to 6 days sooner. A reminder 3 days before a vacancy you saved closes, unless you&apos;ve marked it applied. And AI matching to your CV: upload it once, and AI checks each vacancy&apos;s requirements against it, telling you what you meet and what&apos;s missing. It uses Anthropic&apos;s Claude, with your agreement, after we remove your name and contact details; Anthropic doesn&apos;t train on it. And no ads: partner offers and book promotions are hidden while you&apos;re signed in. Search and every filter stay free. While you have {p.name} you get daily alerts instead of the weekly email, not both.</>,
        ],
      ]
    : [];
  const faq: [string, React.ReactNode][] = [
    ...freeFaq,
    ...billingFaq,
    [
      siteConfig.freeWeeklyEmail ? `Will ${p.name} email me every day?` : "Will I get an email every day?",
      <>Only when there is something new: a new match, a new CV match, or a reminder for a vacancy you saved. If there is none, we don&apos;t send an email that day.</>,
    ],
    [
      "Where do the listings come from?",
      <>From public job feeds. Every listing links to the employer&apos;s own website, where you apply. We never charge anyone to apply for a job.</>,
    ],
    ["Do you list every vacancy?", <>No. {COVERAGE_CAVEAT}</>],
    ["Are you part of the UN?", <>No. {siteConfig.name} is independent and not affiliated with the United Nations, the EU or any employer listed.</>],
  ];

  // The three steps, in order (a real sequence): each marked in one of the logo's three colours.
  const steps = siteConfig.freeWeeklyEmail
    ? [
        { color: "bg-[#0A9EF7]", ink: "text-ink", title: "Tell us what you want", text: `Save a search${BILLING_LIVE ? ", and upload your CV if you like" : ""}. Use any filter: keywords, places, organizations, grades.` },
        BILLING_LIVE
          ? { color: "bg-[#F96A62]", ink: "text-ink", title: "Get your new matches", text: `Every Monday for free, or every morning with ${p.name}, with how well each fits your CV. Each shows its closing date; no email when there's nothing new.` }
          : { color: "bg-[#F96A62]", ink: "text-ink", title: "Get your new matches", text: "Every Monday, each with its closing date. No email in a week with nothing new." },
        { color: "bg-gold", ink: "text-ink", title: "Apply on the employer's site", text: BILLING_LIVE ? `Early, before the vacancy closes. With ${p.name}, we remind you 3 days before a vacancy you saved closes.` : "Early, before the vacancy closes." },
      ]
    : [];

  return (
    <>
      {/* The top band: what Premium does, the two ways in, and the real email on a phone beside it. */}
      {/* Light, as the home page's top, so the navy Premium card stands out where it overlaps the band. */}
      <header className="relative overflow-hidden border-b border-sky-rule bg-sky-wash">
        {/* The site's dotted world map (white dots), faint, beside the headline on wide screens only: it says
            "worldwide" without competing with the plans. Phones keep the band plain so the plans start sooner. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/world-dots.svg" alt="" aria-hidden="true" className="world-dots -top-4 right-[-6rem] hidden h-[calc(100%+2rem)] w-auto opacity-80 lg:block" />
        {/* pt-7: the trail and the heading at the same height as on every other page (PageHeader). */}
        <div className="wrap relative pb-16 pt-7">
          <div>
            <Breadcrumbs items={[{ href: "/", label: "Home" }, { href: "/pricing", label: "Pricing" }]} />
            <h1 className="mt-4 max-w-3xl text-ink">
              {siteConfig.freeWeeklyEmail ? "Apply early to the vacancies that fit you" : "Plans and pricing"}
            </h1>
            <p className="mt-3 max-w-xl leading-relaxed text-tint-ink sm:text-lg">
              {siteConfig.freeWeeklyEmail
                ? BILLING_LIVE
                  ? `Search and every filter are free. ${p.name} emails you new matches every morning, shows which vacancies fit your CV and what's missing, and reminds you before saved ones close, so you apply early.`
                  : `Search and every filter are free. ${p.name}, launching soon, adds daily matches, AI matching to your CV and deadline reminders.`
                : `Every vacancy, search and filter is free. Paid email alerts${BILLING_LIVE ? "" : ", launching soon,"} bring new matches to your inbox so you don't have to keep checking.`}
            </p>
            {share || cov ? (
              // Real numbers only, from the listings (closingWithinWeekShare and coverage).
              // Hidden on phones, so the plans and the price start on the first screen.
              <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-4 max-sm:hidden">
                {share ? (
                  <div className="max-w-[15rem]">
                    <dt className="sr-only">Vacancies that close within a week</dt>
                    <dd>
                      <span className="block font-display text-2xl font-semibold text-ink">{share.replace(/ of$/, "")}</span>
                      <span className="mt-1 block text-sm leading-snug text-tint-ink">vacancies close within a week of being posted</span>
                    </dd>
                  </div>
                ) : null}
                {cov ? (
                  <div className="max-w-[15rem]">
                    <dt className="sr-only">Organizations covered</dt>
                    <dd>
                      <span className="block font-display text-2xl font-semibold text-ink">{cov.count}</span>
                      <span className="mt-1 block text-sm leading-snug text-tint-ink">organizations with open vacancies here</span>
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </div>
        </div>
      </header>

      {/* The free plan on the left on wide screens, daily alerts on the right; on phones daily alerts come first. */}
      {/* From md up both cards share five rows (name, price, button, "What you get", list: CSS subgrid), so their buttons
          and lists start at the same height. */}
      <div className="wrap relative -mt-10 grid gap-6 pb-12 md:grid-cols-2 md:gap-y-0" id="plans">
        {BILLING_LIVE ? (
          <PremiumCard
            size="lg"
            headingId="plan-premium"
            // minmax(0,1fr): the card's one column never grows past the card (a long line inside would be cut off).
            className="md:order-2 md:row-span-5 md:grid md:grid-cols-[minmax(0,1fr)] md:grid-rows-subgrid md:gap-y-0"
            memberView
            pricesFirst
            badge={`${p.trialDays} days free`}
            trust={
              // One line on a wide card; on a narrower one two lines, on the narrowest three, so no line ends in a dot.
              <>
                <span className="whitespace-nowrap @max-[26rem]:block">
                  <svg viewBox="0 0 16 16" className="mr-1.5 inline-block h-3.5 w-3.5 align-[-0.15em] text-gold" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                  Secure checkout by Stripe
                </span>
                <span className="@max-[26rem]:hidden"> · </span>
                <span className="whitespace-nowrap @max-[17rem]:block">Cancel any time</span>
                <span className="@max-[17rem]:hidden"> · </span>
                <span className="whitespace-nowrap @max-[17rem]:block">Refund within 14 days</span>
              </>
            }
            items={[
              ...premiumItems({ every: p.features[0], reminder: p.features[1], cv: p.features[2], noAds: p.features[3] }),
              ...(siteConfig.freeWeeklyEmail ? [{ icon: "plus" as const, text: <span className="text-[#c9d7f5]">Everything in Free, with daily alerts in place of the weekly email</span> }] : []),
            ]}
            // The plan is picked here and carried to the trial form (?plan=), where it is preselected.
            extra={<PlanTiles />}
            ctaLink={<PlanTrialLink source="pricing" label={`Try ${p.name} free for ${p.trialDays} days`} />}
            cta={{ href: "/pricing/trial", source: "pricing", label: `Try ${p.name} free for ${p.trialDays} days` }}
            footnote={trialLine}
          />
        ) : (
          <section className="flex flex-col rounded-2xl border-2 border-brand bg-candy-soft p-7 md:order-2" aria-labelledby="plan-premium">
            <div className="flex items-center justify-between gap-3">
              <h2 id="plan-premium" className="text-ink">{p.name}</h2>
              <span className="rounded-full bg-paper px-2.5 py-0.5 text-xs font-semibold text-ink">Launching soon</span>
            </div>
            <ul className="mt-4 space-y-3 text-ink">
              {p.features.map((f, i) => (
                <li key={f} className={`flex gap-2.5 ${i === 0 ? "font-semibold" : ""}`}><Check />{f}</li>
              ))}
            </ul>
            <TrackedLink href="/pricing/trial" event="premium_cta_click" source="pricing" className="btn btn-gold mt-8">
              {EARLY_ACCESS_BUTTON}
            </TrackedLink>
            <p className="mt-3 text-sm text-slate">{earlyAccessLine()}</p>
          </section>
        )}
        <section className={`flex flex-col rounded-2xl border border-rule bg-paper p-6 shadow-sm sm:p-7 md:order-1 ${BILLING_LIVE ? "md:row-span-5 md:grid md:grid-cols-[minmax(0,1fr)] md:grid-rows-subgrid md:gap-y-0" : ""}`} aria-labelledby="plan-free">
          <h2 id="plan-free" className="text-ink">Free</h2>
          {/* The price in a tile like Premium's plan tiles, so the two cards' prices sit level. */}
          <div className="mt-6 rounded-xl bg-mist p-3.5 ring-1 ring-rule">
            <p className="text-sm font-medium text-slate">Free plan</p>
            <p className="mt-1.5"><span className="font-display text-3xl font-semibold leading-none text-ink">$0</span><span className="mt-1 block text-sm text-slate">No card, no time limit</span></p>
          </div>
          <div className="mt-5 md:self-start">
            <Link href={siteConfig.freeWeeklyEmail ? "/jobs?alert=1#search-alert" : "/jobs"} className="btn btn-outline w-full">
              {siteConfig.freeWeeklyEmail ? "Get the free weekly email" : "Browse jobs"}
            </Link>
            <p className="mt-2.5 text-center text-xs font-medium text-slate">Unsubscribe any time</p>
          </div>
          <h3 className="mt-7 border-t border-rule pt-5 text-base font-semibold text-ink">What you get</h3>
          <ul className="mt-3 space-y-3 text-ink">
            {[
              <>Every vacancy, search and filter</>,
              // The free CV check second, where it is seen: what most people come to Premium for, tried once for free.
              ...(siteConfig.freeWeeklyEmail && BILLING_LIVE ? [
                <span key="cv">
                  <span className="font-semibold">One free CV check:</span> AI finds the 3 open vacancies that fit your CV best, with what you meet and what&apos;s missing
                  <span className="mt-0.5 block text-sm text-slate">Confirm the weekly email, then add your CV on your account page.</span>
                </span>,
              ] : []),
              <>Save as many searches as you like</>,
              ...(siteConfig.freeWeeklyEmail ? [<>A weekly email with their new matches, every Monday</>] : []),
            ].map((f, i) => (
              <li key={i} className="flex gap-2.5"><Check /><span>{f}</span></li>
            ))}
          </ul>
        </section>
      </div>

      {/* The real alert email on a phone, with what each part does. */}
      <div className="wrap pb-4">
        <AlertExample heading={`What a daily ${p.name} email looks like`} />
      </div>

      {steps.length ? (
        <section className="wrap pt-12" aria-labelledby="how-heading">
          <h2 id="how-heading" className="text-ink">How it works</h2>
          <ol className="mt-6 grid gap-6 md:grid-cols-3">
            {steps.map((st, i) => (
              <li key={st.title} className="rounded-2xl border border-rule bg-paper p-6">
                <span aria-hidden="true" className={`inline-flex h-9 w-9 items-center justify-center rounded-full font-display text-lg font-semibold ${st.ink} ${st.color}`}>{i + 1}</span>
                <h3 className="mt-4 text-lg font-semibold text-ink">{st.title}</h3>
                <p className="mt-1.5 leading-relaxed text-slate">{st.text}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section className="wrap-text pb-4 pt-12" aria-labelledby="why-heading">
        <h2 id="why-heading" className="h2-sub text-ink">Why alerts help</h2>
        <ul className="mt-3 space-y-2.5 leading-relaxed text-ink">
          {[
            oneEmailLine(cov),
            "When we find the same vacancy on more than one site, we list it once (matched by organization and vacancy number, or by title, place and closing date).",
          ].map((line) => (
            <li key={line} className="flex gap-2.5"><Check />{line}</li>
          ))}
        </ul>
      </section>

      <Testimonials className="wrap pt-12" />

      <section className="wrap-text py-12" aria-labelledby="faq-heading">
        <h2 id="faq-heading" className="h2-sub text-ink">Questions</h2>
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
