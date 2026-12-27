import type { Metadata } from "next";
import Link from "next/link";
import { FrequencyForm } from "@/components/account-forms";
import { StripUrlToken } from "@/components/strip-url-token";
import { CancelPlanForm, ManageSearchList, SignInLinkForm } from "@/components/token-forms";
import { planRenewal } from "@/lib/billing/notices";
import { LIVE_STATUSES } from "@/lib/billing/subscriptions";
import { sql } from "@/lib/db";
import { describeSearch, listSavedSearches } from "@/lib/saved-searches";
import { findByUnsubscribeToken } from "@/lib/subscribers";
import { siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";
// The token is in the address: no referrer goes to any other site, and it is taken out of the address
// bar once the page has loaded (the forms carry it).
export const metadata: Metadata = { title: "Manage your alerts", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { searchParams: Promise<{ token?: string | string[] }> };

/**
 * "Manage your alerts", the link in alert, weekly and reminder emails (the unsubscribe token). Alert
 * emails are often forwarded, so this page only manages the emails: stop a search, daily or weekly,
 * unsubscribe. The account itself (saved jobs, CV, plan and billing) needs a sign-in link, emailed to
 * the address; adding searches happens on the jobs page.
 */
export default async function ManageAlertsPage({ searchParams }: Props) {
  const raw = (await searchParams).token;
  const token = typeof raw === "string" ? raw : "";
  const sub = await findByUnsubscribeToken(token);
  if (!sub) {
    return (
      <div className="wrap-text py-20">
        <h1 className="text-ink">Manage your alerts</h1>
        <p className="mt-3 text-lg text-slate">This link isn&apos;t valid. Use the link at the bottom of our latest email, or sign in.</p>
        <p className="mt-6"><Link href="/account/login" className="btn btn-primary">Sign in</Link></p>
      </div>
    );
  }
  const [searches, [row]] = await Promise.all([
    listSavedSearches(sub.id).catch(() => []).then((list) =>
      Promise.all(list.map(async (s) => {
        const described = s.label || (s.search ? await describeSearch(s.search).catch(() => null) : null) || (s.search ? "Your search" : "All new vacancies");
        // The member's name for the alert first, its search in words below it.
        return { id: s.id, paused: s.paused, label: s.name || described, detail: s.name ? described : undefined };
      }))),
    sql<{ frequency: "daily" | "weekly" }[]>`select frequency from subscribers where id = ${sub.id}`,
  ]);
  const premium = LIVE_STATUSES.includes(sub.billing_status);
  const off = sub.status === "unsubscribed";
  const card = "rounded-2xl border border-rule bg-paper p-5 sm:p-6";
  return (
    <div className="wrap-text py-12">
      <StripUrlToken params={["token"]} />
      <h1 className="text-ink">Manage your alerts</h1>
      <p className="mt-1 truncate text-slate">{sub.email}</p>

      <section className={`${card} mt-6`} aria-labelledby="searches-h">
        <h2 id="searches-h" className="h2-sub text-ink">Your searches</h2>
        {off ? (
          <p className="mt-2 text-slate">You&apos;re unsubscribed, so no alerts are sent.</p>
        ) : searches.length ? (
          <ManageSearchList token={token} searches={searches} />
        ) : (
          <p className="mt-2 text-slate">{premium ? "No searches yet." : "All new vacancies: you get the newest vacancies each week."}</p>
        )}
        <p className="mt-3 text-sm text-slate">
          {searches.some((x) => x.paused) ? "The free plan follows the first search; the others are paused. To follow another one, sign in to your account, or " : searches.length === 1 && !premium ? "To follow a different search, " : "To add a search, "}
          <Link href="/jobs" className="font-medium text-accent underline underline-offset-2">search the jobs</Link> and choose &quot;Email me new jobs for this search&quot;.
        </p>
      </section>

      {premium && !off ? (
        <section className={`${card} mt-6`} aria-labelledby="freq-h">
          <h2 id="freq-h" className="h2-sub text-ink">How often</h2>
          <div className="mt-3"><FrequencyForm token={token} current={row?.frequency ?? "daily"} /></div>
        </section>
      ) : null}

      <section className={`${card} mt-6`} aria-labelledby="account-h">
        <h2 id="account-h" className="h2-sub text-ink">Your account</h2>
        <p className="mt-2 text-slate">
          Saved jobs, CV matching and your {siteConfig.premium.name} plan are in your account. Links in alert emails don&apos;t sign in, so they&apos;re safe to forward: we&apos;ll email you a sign-in link.
        </p>
        <div className="mt-4 flex flex-wrap items-start gap-3">
          <SignInLinkForm token={token} />
          {planRenewal(sub)?.canCancel ? <CancelPlanForm token={token} quiet /> : null}
        </div>
      </section>

      <p className="mt-6 text-sm text-slate">
        {off ? null : <>Want no emails at all? <Link href={`/alerts/unsubscribe?token=${encodeURIComponent(token)}`} className="font-medium text-accent underline underline-offset-2">Unsubscribe</Link></>}
      </p>
    </div>
  );
}
