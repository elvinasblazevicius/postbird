import type { Metadata } from "next";
import { StripUrlToken } from "@/components/strip-url-token";
import { CancelPlanForm, StopSearchForm, UnsubscribeForm } from "@/components/token-forms";
import { planRenewal } from "@/lib/billing/notices";
import { findByUnsubscribeToken } from "@/lib/subscribers";
import { describeSearch, listSavedSearches } from "@/lib/saved-searches";

export const dynamic = "force-dynamic";
// The token is in the address: no referrer at all goes to any other site, and the token is taken
// out of the address bar once the page has loaded (the forms carry it).
export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false }, referrer: "no-referrer" };

const TOKEN_PARAMS = ["token", "search"];

type Props = { searchParams: Promise<{ token?: string | string[]; search?: string | string[] }> };

export default async function UnsubscribePage({ searchParams }: Props) {
  const params = await searchParams;
  const raw = params.token;
  // A repeated parameter arrives as an array; findByUnsubscribeToken accepts only a well-formed token.
  const token = typeof raw === "string" ? raw : "";
  const sub = await findByUnsubscribeToken(token);
  // A running plan (trial, paying, payment overdue or paused): unsubscribing stops emails, not the plan.
  const renewal = sub ? planRenewal(sub) : null;
  // Several saved searches: one can be stopped and the rest kept (the link under a search in an email picks it).
  const searches = sub && sub.status !== "unsubscribed"
    ? await Promise.all((await listSavedSearches(sub.id).catch(() => [])).map(async (s) => {
      const described = s.label || (s.search ? await describeSearch(s.search).catch(() => null) : null) || (s.search ? "Your search" : "All new vacancies");
      // The member's name for the alert (as the email's "Stop a search" link reads), its search in words below it.
      return { id: s.id, label: `${s.name || described}${s.paused ? " (paused)" : ""}`, detail: s.name ? described : undefined };
    }))
    : [];
  const picked = searches.length > 1 ? searches.find((s) => String(s.id) === (typeof params.search === "string" ? params.search : "")) : undefined;
  const others = searches.length > 1 ? searches.filter((s) => s !== picked) : [];
  const stopOne = searches.length > 1 ? (
    <div className="mt-4 mb-8 rounded-xl border border-rule bg-paper p-5">
      {picked ? (
        <>
          <p className="text-lg text-ink">Stop emails for <strong>{picked.label}</strong> and keep your other searches?</p>
          <div className="mt-4"><StopSearchForm token={token} id={picked.id} primary /></div>
        </>
      ) : (
        <p className="text-lg text-ink">Stop just one of your searches and keep the rest:</p>
      )}
      {others.length ? (
        <ul className="mt-4 divide-y divide-rule border-t border-rule">
          {others.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0 flex-1 text-ink">{s.label}{s.detail ? <span className="block text-sm text-slate">{s.detail}</span> : null}</span>
              <StopSearchForm token={token} id={s.id} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  ) : null;
  return (
    <div className="wrap-text py-20">
      <StripUrlToken params={TOKEN_PARAMS} />
      <h1 className="text-ink">{picked ? "Stop a search" : "Unsubscribe"}</h1>
      {stopOne}
      {stopOne ? <h2 className="h2-sub text-ink">Or stop all emails</h2> : null}
      {!sub ? (
        <p className="mt-3 text-lg text-slate">This unsubscribe link isn&apos;t valid. Use the link at the bottom of any of our emails.</p>
      ) : renewal ? (
        <>
          <p className="mt-3 text-lg text-slate">
            {sub.status === "unsubscribed"
              ? <><strong className="text-ink">{sub.email}</strong> is already unsubscribed from alerts.</>
              : <>Unsubscribing <strong className="text-ink">{sub.email}</strong> stops our alert emails only.</>}
            {renewal.canCancel ? " It does not cancel your plan." : ""}
          </p>
          <p className="mt-3 rounded-xl bg-signal-bg p-4 text-[1.02rem] leading-relaxed text-ink">{renewal.sentence}</p>
          {renewal.chargesAhead ? (
            <p className="mt-3 text-[0.95rem] text-slate">
              To stop payments, cancel the plan: &quot;Cancel my plan&quot; emails you a link to your account, where you cancel it. You&apos;ll still get emails about the
              plan itself, such as a reminder before a free trial ends, and the receipts Link sends for Stripe.
            </p>
          ) : null}
          <div className="mt-6 flex flex-wrap items-start gap-3">
            {renewal.canCancel ? <CancelPlanForm token={token} /> : null}
            {sub.status === "unsubscribed" ? null : <UnsubscribeForm token={token} label={renewal.canCancel ? "Just stop emails" : "Unsubscribe"} secondary={renewal.canCancel} />}
          </div>
        </>
      ) : sub.status === "unsubscribed" ? (
        <p className="mt-3 text-lg text-slate"><strong className="text-ink">{sub.email}</strong> is already unsubscribed. We won&apos;t email you again.</p>
      ) : (
        <>
          <p className="mt-3 mb-6 text-lg text-slate">
            Stop all emails to <strong className="text-ink">{sub.email}</strong>?
          </p>
          <UnsubscribeForm token={token} />
        </>
      )}
    </div>
  );
}
