import { MAX_SAVED_SEARCHES } from "@/lib/saved-search-limit";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { sharedTitle, shareMetadata } from "@/lib/share-metadata";
import { siteConfig } from "@/lib/site";

/**
 * Built at deploy without the database, so the header and footer list only the employer types that
 * always have vacancies; rendered again at most hourly after that, with the real counts.
 */
export const revalidate = 3600;

const TITLE = "Help";
const DESCRIPTION = `Answers about signing in, job alerts, saved vacancies, CV matching and ${siteConfig.premium.name} on ${siteConfig.name}.`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/help" },
  ...shareMetadata(sharedTitle(TITLE), DESCRIPTION),
};

type Item = { q: string; a: React.ReactNode };

const link = "font-medium text-accent underline underline-offset-2";

/** Short answers to what people ask most, grouped by task. Static: nothing here depends on the visitor. */
export default function HelpPage() {
  const p = siteConfig.premium;
  const groups: { title: string; items: Item[] }[] = [
    {
      title: "Signing in",
      items: [
        {
          q: "How do I sign in? There's no password.",
          a: (
            <>
              Right, there isn&apos;t one. On the <Link href="/account/login" className={link}>Sign in</Link> page, enter the address you get our emails at, and we email you a
              sign-in link. It works for 24 hours: open it on each device you use, and each one stays signed in.
            </>
          ),
        },
        {
          q: "The sign-in email hasn't arrived.",
          a: (
            <>
              Give it a minute and check your spam or promotions folder. We only send it to addresses that have signed up for alerts or {p.name}, so use the same address.
              Up to 3 links an hour and 5 a day can be sent to one address; after that, try again later.
            </>
          ),
        },
        {
          q: "A button in an older email doesn't open my account any more.",
          a: <>Emails sent before we changed sign-in carried a lasting link to the account. Those links no longer sign in, so a forwarded email can&apos;t open anyone&apos;s account. Ask for a new sign-in link on the <Link href="/account/login" className={link}>Sign in page</Link>.</>,
        },
        {
          q: "How do I sign in on my phone as well?",
          a: <>Open the sign-in link from your email on the phone too, within 24 hours, or ask for a new one there. Each device stays signed in to the same account, with the same saved jobs and searches.</>,
        },
        {
          q: "Can I forward an alert email?",
          a: <>Yes. Links in alert emails don&apos;t sign in: &quot;Manage your alerts&quot; only changes your searches and emails. Your saved jobs, CV and plan need a sign-in link, which we email only to you. Don&apos;t forward emails about your account or plan (sign-in, welcome, trial reminder): their buttons sign in.</>,
        },
        {
          q: "I signed in on someone else's device.",
          a: <>On your account page, choose &quot;Sign out on all devices&quot;. Every device is signed out; then ask for a new sign-in link.</>,
        },
        {
          q: "I signed in, but I'm signed out again.",
          a: <>Private windows, and browsers set to clear cookies, forget the sign-in when they close. Opening a link in your email app can also use that app&apos;s own browser, and &quot;Sign out on all devices&quot; signs out every browser. Sign in again in the browser you normally use.</>,
        },
      ],
    },
    {
      title: "Job alerts",
      items: [
        {
          q: "How do I get alerts for a search?",
          a: (
            <>
              Search the <Link href="/jobs" className={link}>jobs</Link> with the keywords and filters you want, then choose &quot;Email me new jobs for this search&quot; above the results.
              The free plan follows one search; {p.name} follows up to {MAX_SAVED_SEARCHES}.
            </>
          ),
        },
        {
          q: "How often do alerts come?",
          a: <>The free email comes once when you confirm your address, if vacancies from the past week match your search, and then once a week, on Mondays. With {p.name} it comes every day, and you can switch between daily and weekly on your account page. All your searches arrive together in one email.</>,
        },
        {
          q: "How do I change or remove a search, or stop the emails?",
          a: <>On your account page, each search has &quot;Edit&quot; and &quot;Remove&quot;. &quot;Edit&quot; opens it on the jobs page: change the filters and save. On the free plan, adding another search asks first whether it should take the place of the one you have. When {p.name} ends, extra searches are paused, not deleted: choose the one to follow on your account page. Every email has an unsubscribe link at the bottom, and so does the account page.</>,
        },
        {
          q: "How do I delete my account?",
          a: <>At the bottom of your account page, under &quot;Delete your account&quot;: tick the box and choose &quot;Delete my account&quot;. Your address, alerts, saved jobs, CV and settings are deleted at once. While a {p.name} plan is running, choose &quot;Delete my account when my plan ends&quot; instead: the plan is canceled so it doesn&apos;t renew, and the account is deleted when it ends. See the <Link href="/privacy#delete" className={link}>privacy policy</Link>.</>,
        },
      ],
    },
    {
      title: "Saved jobs",
      items: [
        {
          q: "Why do I need to sign in to save a vacancy?",
          a: <>Saved vacancies are kept in your account, so you see the same list, and where you are with each application, on every device.</>,
        },
        {
          q: "Will I be reminded before a saved vacancy closes?",
          a: <>With {p.name}, yes: once, 3 days before it closes, unless you&apos;ve marked it as applied.</>,
        },
      ],
    },
    {
      title: "CV matching",
      items: [
        {
          q: "How does CV matching work?",
          a: (
            <>
              It&apos;s part of {p.name}, so you can try it during the {p.trialDays}-day free trial. Upload your CV on your account page and agree to AI matching. Your name and contact details are removed first; then Anthropic&apos;s Claude compares
              your CV with each vacancy&apos;s requirements and explains the fit. {p.name} matches your CV with vacancies in the places your saved searches name (anywhere, if none names a place), following the Hide choices all your searches make and leaving out local-only posts outside countries you name; you can choose matches from anywhere on your account page. Delete your CV any time ({p.name} members can also turn matching off), and what it found is deleted. Details are in the{" "}
              <Link href="/privacy" className={link}>privacy policy</Link>.
            </>
          ),
        },
      ],
    },
    {
      title: `${p.name} and billing`,
      items: [
        {
          q: `What does ${p.name} cost?`,
          a: <>{p.trialDays} days free, then {p.priceSummary}. A card is needed for the free trial; cancel during the trial and you pay nothing. See <Link href="/pricing" className={link}>Pricing</Link>.</>,
        },
        {
          q: "How do I cancel?",
          a: (
            <>
              On your account page, open &quot;Cancel your plan&quot;, then choose &quot;Cancel plan&quot;. You keep {p.name} until the end of the period you&apos;ve paid for and aren&apos;t charged again. You can also cancel
              in your Link account at link.com (sign in with the email you paid with): Link is Stripe&apos;s merchant of record service, which sells the plan and handles payments for us.
            </>
          ),
        },
        {
          q: "Can I get a refund?",
          a: <>Yes, within 14 days of any charge: email us and we refund it in full. A refund also cancels your plan, so your alerts stop, unless you ask us to keep it running. See the <Link href="/refunds" className={link}>refund policy</Link>.</>,
        },
      ],
    },
    {
      title: "Applying",
      items: [
        {
          q: "Do you handle applications?",
          a: <>No. {siteConfig.name} isn&apos;t the employer and isn&apos;t affiliated with them. Each vacancy links to the employer&apos;s own website, where you apply, and only the employer can tell you about your application.</>,
        },
      ],
    },
  ];

  return (
    <>
      <PageHeader title="Help" crumbs={[{ href: "/", label: "Home" }, { href: "/help", label: "Help" }]} />
      <div className="wrap-text py-10 text-[1.02rem] leading-relaxed text-ink">
        {groups.map((g) => (
          <section key={g.title} className="mt-8 first:mt-0">
            <h2 className="h2-sub">{g.title}</h2>
            <div className="mt-3 divide-y divide-rule rounded-xl border border-rule bg-paper">
              {g.items.map((it) => (
                <details key={it.q} className="group">
                  <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 font-medium hover:bg-mist [&::-webkit-details-marker]:hidden">
                    {it.q}
                    <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-slate transition-transform group-open:rotate-180" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
                  </summary>
                  <div className="px-5 pb-4 text-slate">{it.a}</div>
                </details>
              ))}
            </div>
          </section>
        ))}
        <p className="mt-10 rounded-xl bg-mist p-5">
          Still stuck? <Link href="/contact" className={link}>Contact us</Link>. We reply by email, usually within three working days.
        </p>
      </div>
    </>
  );
}
