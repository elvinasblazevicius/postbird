import { sql } from "@/lib/db";
import { isEmailConfigured } from "@/lib/email";
import { BILLING_LIVE } from "@/lib/billing/live";
import { adminCancelPlanAction, adminDeleteAccountAction, adminDeleteWhenPlanEndsAction, adminKeepAccountAction, endGiftPlanAction, giftPlanAction, notifyWaitlistAction, resendConfirmationsAction, sendDigestNowAction } from "../actions";
import { isLiveStatus } from "@/lib/billing/statuses";
import { formatDate } from "@/lib/site";
import { CONFIRMATION_RESEND_HOURS } from "../confirmations";
import { requireAdmin } from "../guard";
import { describeSearchFilters, organizationNames } from "../insights";
import { EMAIL_PROBLEM_WORDS, isPlanFilter, isSubscriberStatus, listSubscribers, PLAN_FILTERS, STATUS_WORDS, SUBSCRIBER_STATUSES } from "../subscriber-list";
import { A, AdminShell, Card, ConfirmTick, fmtDateTime, smallBtn, Stat, StatusPill, Table, tap, weekWords } from "../ui";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ msg?: string; q?: string; status?: string; plan?: string; page?: string }> };

const one = (v: unknown) => (typeof v === "string" ? v : "");
const btn = "rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-medium text-ink hover:bg-mist disabled:opacity-50 max-sm:min-h-11";
const field = "min-h-10 rounded-lg border border-rule bg-paper px-3 text-sm max-sm:min-h-11";

/** A saved search's filters (a query string), each as one comma-separated value. */
function searchFilters(search: string): { q: string | null; filters: Record<string, string> } {
  const p = new URLSearchParams(search);
  const filters: Record<string, string> = {};
  for (const k of new Set(p.keys())) if (k !== "q") filters[k] = p.getAll(k).join(",");
  return { q: p.get("q"), filters };
}

/** A saved search in a few plain words: “health” · Organization: UNICEF · Country: Kenya. "" is every new vacancy. */
function briefSearch(search: string, orgNames: Map<string, string>): string {
  const { q, filters } = searchFilters(search);
  const parts = [q ? `“${q}”` : "", ...describeSearchFilters(filters, orgNames)].filter(Boolean);
  return parts.length ? parts.join(" · ") : "every new vacancy";
}

export default async function SubscribersPage({ searchParams }: Props) {
  await requireAdmin();
  const sp = await searchParams;
  const msg = one(sp.msg);
  const q = one(sp.q).trim().toLowerCase().slice(0, 120);
  const status = isSubscriberStatus(sp.status) ? sp.status : null;
  const plan = isPlanFilter(sp.plan) ? sp.plan : null;
  const [[c], list, digests] = await Promise.all([
    sql<{ alerts: number; weekly: number; pending: number; waitlist_all: number; waitlist_to_notify: number; unsub: number; total: number; trialing: number; paying: number; overdue: number }[]>`
      select count(*) filter (where status = 'confirmed' and wants_alerts)::int as alerts,
             count(*) filter (where status = 'confirmed' and weekly_email and billing_status not in ('trialing', 'active', 'past_due', 'paused'))::int as weekly,
             count(*) filter (where status = 'confirmed' and premium_waitlist and waitlist_notified_at is null
                                and billing_status not in ('trialing', 'active', 'past_due', 'paused'))::int as waitlist_to_notify,
             count(*) filter (where status = 'pending')::int as pending,
             count(*) filter (where premium_waitlist and status <> 'unsubscribed')::int as waitlist_all,
             count(*) filter (where status = 'unsubscribed')::int as unsub,
             count(*) filter (where billing_status = 'trialing')::int as trialing,
             count(*) filter (where billing_status = 'active' and not plan_gift)::int as paying,
             count(*) filter (where billing_status in ('past_due', 'paused'))::int as overdue,
             count(*)::int as total
      from subscribers`,
    listSubscribers({ q, status, plan, page: Number(sp.page) }),
    sql<{ period_key: string; status: string; recipients: number; sent: number; failed: number; jobs_included: number; started_at: Date; message: string | null }[]>`
      select period_key, status, recipients, sent, failed, jobs_included, started_at, message from digests order by id desc limit 8`,
  ]);
  const emailOn = isEmailConfigured();
  // Organizations by name, as on the overview (a saved search holds their short web names: "unicef").
  const orgNames = await organizationNames(
    list.rows.flatMap((r) => r.searches).flatMap((x) => { const f = searchFilters(x).filters; return [f.org, f.xorg].flatMap((v) => (v ? v.split(",") : [])); }),
  ).catch(() => new Map<string, string>());
  const filtered = Boolean(q || status || plan);
  const pageLink = (page: number) => `/admin/subscribers?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(plan ? { plan } : {}), ...(page > 1 ? { page: String(page) } : {}) })}`;

  return (
    <AdminShell title="Subscribers" active="/admin/subscribers">
      {/* Shown as written: the actions send whole sentences, so a hyphen in "early-access" stays a hyphen. */}
      {msg ? <Card className="mb-6 text-sm text-ink"><p role="status">{msg === "email-not-configured" ? "Email isn't set up yet (RESEND_API_KEY missing)." : msg.slice(0, 300)}</p></Card> : null}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat label="Confirmed alert subscribers" value={c.alerts} hint={`${c.weekly} get the free weekly email`} />
        <Stat label="On a paid plan" value={c.trialing + c.paying} hint={`${c.trialing} in free trial, ${c.paying} paying${c.overdue ? `; ${c.overdue} more with a failed or paused payment` : ""}`} />
        <Stat label="Awaiting confirmation" value={c.pending} />
        <Stat label="Unsubscribed" value={c.unsub} hint={`${c.total} addresses in total`} />
      </div>

      <div className="mt-6 grid gap-3 lg:grid-cols-2">
        <form action={resendConfirmationsAction} className="flex flex-wrap items-center gap-3 rounded-xl border border-rule bg-paper p-4">
          <p className="w-full text-sm text-ink">
            <strong>Send confirmation emails to unconfirmed sign-ups.</strong> Up to 100 per click. Nobody is emailed more than once in {CONFIRMATION_RESEND_HOURS} hours,
            the sign-up&apos;s own email included.
          </p>
          <ConfirmTick disabled={!emailOn}>Yes, email them now</ConfirmTick>
          <button disabled={!emailOn} className={btn}>Send confirmation emails</button>
        </form>
        <form action={sendDigestNowAction} className="flex flex-wrap items-center gap-3 rounded-xl border border-rule bg-paper p-4">
          <p className="w-full text-sm text-ink">
            <strong>Send this week&apos;s free weekly email now.</strong> To every free subscriber with new matches, on any day; still at most one weekly email per person per week.
          </p>
          <ConfirmTick disabled={!emailOn}>Yes, send it now</ConfirmTick>
          <button disabled={!emailOn} className={btn}>Send weekly email</button>
        </form>
      </div>

      <form action={giftPlanAction} className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-rule bg-paper p-4">
        <div className="w-full text-sm text-ink">
          <strong>Give a free plan.</strong> Premium (daily alerts, closing reminders, CV matching), free for as long as you like, with no card and nothing
          charged. They get an email saying so, with the link to their account (someone new confirms their address first). End it
          below at any time.
        </div>
        <label className="text-sm text-ink" htmlFor="gift-email">Their email</label>
        <input id="gift-email" name="email" type="email" required placeholder="name@example.com" className={`${field} w-72 max-w-full`} />
        <ConfirmTick disabled={!emailOn}>Give them a free plan</ConfirmTick>
        <button disabled={!emailOn} className={btn}>Give free plan</button>
      </form>
      {!emailOn ? <p className="mt-2 text-sm text-slate">The email buttons turn on once the site can send email: the email service&apos;s key in the site&apos;s settings on Netlify (RESEND_API_KEY), and your domain verified with that service (Resend).</p> : null}

      <h2 id="weekly" className="mt-10 scroll-mt-4 text-xl font-semibold text-ink">Free weekly emails</h2>
      <p className="mt-1 text-sm text-slate">Sent on Mondays by the daily scheduled job: each free subscriber gets the past week&apos;s new matches for their searches, or nothing when there are none. &ldquo;Had matches&rdquo; is how many subscribers had something to be sent; the rest got no email that week.</p>
      <div className="mt-3">
        {/* Sent and Failed come first, so a failure shows on a phone without scrolling the table. */}
        <Table head={["Week", "Status", "Failed", "Sent", "Had matches", "New jobs", "Started", "Note"]}>
          {digests.map((d) => (
            <tr key={d.period_key}>
              <td className="px-4 py-2 whitespace-nowrap">{weekWords(d.period_key)}</td><td className="px-4 py-2"><StatusPill status={d.status} /></td>
              <td className={`px-4 py-2 tabular-nums ${d.failed ? "font-semibold text-[#9b1c1c]" : ""}`}>{d.failed}</td>
              <td className="px-4 py-2 tabular-nums">{d.sent}</td><td className="px-4 py-2 tabular-nums">{d.recipients}</td>
              <td className="px-4 py-2 tabular-nums">{d.jobs_included}</td><td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(d.started_at)}</td><td className="px-4 py-2 text-xs text-slate">{d.message}</td>
            </tr>
          ))}
          {digests.length === 0 ? <tr><td colSpan={8} className="px-4 py-3 text-slate">No weekly emails sent yet.</td></tr> : null}
        </Table>
      </div>

      <h2 id="list" className="mt-10 scroll-mt-4 text-xl font-semibold text-ink">{filtered ? "Addresses found" : "All addresses, newest first"}</h2>
      <form className="mt-3 flex flex-wrap items-end gap-3" action="/admin/subscribers#list" method="get">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate" htmlFor="sub-q">Email, or part of it</label>
          <input id="sub-q" name="q" defaultValue={q} placeholder="name@example.com" className={`${field} w-64 max-w-full`} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate" htmlFor="sub-status">Email confirmed?</label>
          <select id="sub-status" name="status" defaultValue={status ?? ""} className={field}>
            <option value="">Any</option>
            {SUBSCRIBER_STATUSES.map((s) => <option key={s} value={s}>{STATUS_WORDS[s]}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate" htmlFor="sub-plan">Plan</label>
          <select id="sub-plan" name="plan" defaultValue={plan ?? ""} className={field}>
            <option value="">Any</option>
            {PLAN_FILTERS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </div>
        <button className={btn}>Show</button>
        {filtered ? <A href="/admin/subscribers#list" className={`text-sm text-accent underline ${tap} sm:pb-2`}>Show all</A> : null}
        {/* A file download (a route, not a page), so a plain link: the catch-all "not found" page makes the linter take it for a page. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/subscribers/export" className={`${btn} inline-flex items-center sm:ml-auto`}>Download all as CSV</a>
      </form>
      <p className="mt-2 text-sm text-slate">
        To cancel a plan a subscriber asked to cancel: find them, choose when, tick the box and press Cancel plan. &ldquo;At the end of the
        period&rdquo; stops renewal with no further charge (a free trial just ends); &ldquo;Now&rdquo; ends it at once. Refunds are made in the Stripe dashboard.
        To delete an account someone asked to have deleted, tick its box and press Delete account. A running paid plan can&apos;t be deleted at once: &ldquo;Delete when the plan ends&rdquo; sets it to end at the end of its period (no further charge) and the daily job deletes the account once it has ended. A free plan you gave ends with the account.
        &ldquo;Email problem&rdquo;: the address bounced for good or reported our email as spam, so nothing more is sent to it.
      </p>
      <p className="mt-3 text-sm text-ink" role="status">
        {list.total.toLocaleString("en-US")} {list.total === 1 ? "address" : "addresses"}{filtered ? (list.total === 1 ? " matches" : " match") : ""}{list.pages > 1 ? ` · page ${list.page} of ${list.pages}` : ""}
      </p>
      <div className="mt-2">
        <Table stack head={["Email", "Email confirmed?", "Email problem", "Plan and emails", "Watching for", "Change plan or delete"]}>
          {list.rows.map((s) => (
            <tr key={s.id} className="align-top">
              <td className="max-w-[17rem] px-4 py-2 [overflow-wrap:anywhere]">
                <span className="max-sm:font-medium">{s.email}</span>
                <div className="text-xs text-slate">joined {fmtDateTime(s.created_at)}{s.source ? ` · from ${s.source}` : ""}</div>
              </td>
              <td className="px-4 py-2"><StatusPill status={s.status} label={STATUS_WORDS[s.status]} /></td>
              <td data-label={s.email_problem ? "Email problem" : undefined} className="px-4 py-2">
                {s.email_problem ? (
                  <span className="font-medium text-[#9b1c1c]">
                    {EMAIL_PROBLEM_WORDS[s.email_problem] ?? s.email_problem}
                    {s.email_problem_at ? <span className="block text-xs font-normal text-slate">{fmtDateTime(s.email_problem_at)}</span> : null}
                  </span>
                ) : <span className="text-slate max-sm:hidden">—</span>}
              </td>
              <td data-label="Plan and emails" className="px-4 py-2">{s.plan_gift && s.billing_status === "active" ? "daily alerts: free plan (given by you)" : s.billing_status && s.billing_status !== "none"
                ? `Premium: ${PLAN_STATE[s.billing_status] ?? s.billing_status}${s.plan_interval ? ` (${s.plan_interval === "quarter" ? "3 months" : "monthly"})` : ""}`
                : [s.wants_alerts && "free weekly email", s.premium_waitlist && "early-access list"].filter(Boolean).join(", ") || <span className="text-slate">nothing</span>}</td>
              <td data-label="Watching for" className="max-w-[16rem] px-4 py-2 text-xs text-slate [overflow-wrap:anywhere]">
                {s.searches.length ? s.searches.slice(0, 4).map((x, i) => <div key={i}>{briefSearch(x, orgNames)}</div>) : null}
                {s.searches.length > 4 ? <div>and {s.searches.length - 4} more saved searches</div> : null}
                {Object.entries(s.preferences ?? {}).filter(([k]) => ["keywords", "organizations", "locations", "remind_job"].includes(k)).map(([k, v]) => `${k}: ${v}`).join(" | ")}
                {s.waitlist_note ? <div className="mt-1 text-ink">“{s.waitlist_note}”</div> : null}
                {!s.searches.length && !s.waitlist_note && !Object.keys(s.preferences ?? {}).some((k) => ["keywords", "organizations", "locations", "remind_job"].includes(k)) ? "—" : null}
              </td>
              <td className="px-4 py-2">
                {s.has_sub && isLiveStatus(s.billing_status) ? (
                  <form action={adminCancelPlanAction} className="flex w-[13.5rem] max-w-full flex-col gap-1.5 text-xs text-ink max-sm:w-full max-sm:text-sm">
                    <input type="hidden" name="id" value={s.id} />
                    <select name="when" aria-label="When to cancel" className="w-full rounded border border-rule bg-paper px-2 py-1 max-sm:min-h-11">
                      <option value="period">{s.billing_status === "trialing" ? "When the trial ends (no charge)" : "At the end of the period"}</option>
                      <option value="now">Now</option>
                    </select>
                    <ConfirmTick className="!text-xs max-sm:!text-sm">They asked to cancel</ConfirmTick>
                    <button className={`self-start ${smallBtn} hover:border-red-700 hover:text-red-700`}>Cancel plan</button>
                  </form>
                ) : s.plan_gift && !s.has_sub ? (
                  <form action={endGiftPlanAction} className="flex flex-col gap-1.5 text-xs text-ink max-sm:text-sm">
                    <input type="hidden" name="id" value={s.id} />
                    <ConfirmTick className="!text-xs max-sm:!text-sm">End their free plan</ConfirmTick>
                    <button className={`self-start ${smallBtn} hover:border-red-700 hover:text-red-700`}>End free plan</button>
                  </form>
                ) : null}
                {/* Not while a paid plan runs (Stripe would go on charging): it ends first, then the daily job deletes the account (src/lib/delete-account.ts). */}
                {s.has_sub && isLiveStatus(s.billing_status) && !s.plan_gift ? (
                  s.delete_requested_at ? (
                    <form action={adminKeepAccountAction} className="mt-3 flex w-[13.5rem] max-w-full flex-col gap-1.5 border-t border-rule pt-3 text-xs text-ink max-sm:w-full max-sm:text-sm">
                      <input type="hidden" name="id" value={s.id} />
                      <p>Deleted when the plan ends{s.plan_ends_at ? <> on {formatDate(s.plan_ends_at)}</> : null}.</p>
                      <button className={`self-start ${smallBtn}`}>Keep the account</button>
                    </form>
                  ) : (
                    <form action={adminDeleteWhenPlanEndsAction} className="mt-3 flex w-[13.5rem] max-w-full flex-col gap-1.5 border-t border-rule pt-3 text-xs text-ink max-sm:w-full max-sm:text-sm">
                      <input type="hidden" name="id" value={s.id} />
                      <ConfirmTick className="!text-xs max-sm:!text-sm">They asked to delete their account</ConfirmTick>
                      <button className={`self-start ${smallBtn} hover:border-red-700 hover:text-red-700`}>Delete when the plan ends</button>
                    </form>
                  )
                ) : (
                  <form action={adminDeleteAccountAction} className={`flex flex-col gap-1.5 text-xs text-ink max-sm:text-sm ${(s.has_sub && isLiveStatus(s.billing_status)) || (s.plan_gift && !s.has_sub) ? "mt-3 border-t border-rule pt-3" : ""}`}>
                    <input type="hidden" name="id" value={s.id} />
                    <ConfirmTick className="!text-xs max-sm:!text-sm">Delete everything kept for them</ConfirmTick>
                    <button className={`self-start ${smallBtn} hover:border-red-700 hover:text-red-700`}>Delete account</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
          {list.rows.length === 0 ? <tr><td colSpan={6} className="px-4 py-3 text-slate">{filtered ? "No address matches." : "No sign-ups yet."}</td></tr> : null}
        </Table>
      </div>
      {list.pages > 1 ? (
        <nav aria-label="Pages" className="mt-4 flex items-center gap-4 text-sm">
          {list.page > 1 ? <A className={`text-accent hover:underline ${tap}`} href={`${pageLink(list.page - 1)}#list`}>Previous</A> : <span className="text-slate">Previous</span>}
          <span className="text-slate">Page {list.page} of {list.pages}</span>
          {list.page < list.pages ? <A className={`text-accent hover:underline ${tap}`} href={`${pageLink(list.page + 1)}#list`}>Next</A> : <span className="text-slate">Next</span>}
        </nav>
      ) : null}

      {/* From before paid alerts opened: kept out of the way, and only while anyone is still on the list. */}
      {c.waitlist_all > 0 ? (
        <details className="mt-10 rounded-xl border border-rule bg-paper p-4">
          <summary className="cursor-pointer text-sm font-semibold text-ink max-sm:flex max-sm:min-h-11 max-sm:items-center">Early-access list: {c.waitlist_all} {c.waitlist_all === 1 ? "address" : "addresses"}, {c.waitlist_to_notify} still to email</summary>
          <form action={notifyWaitlistAction} className="mt-3 flex flex-wrap items-center gap-3">
            <div className="text-sm text-ink">
              <strong>Email the early-access list: alerts are open.</strong>{" "}
              One email to each confirmed early-access member not on a plan ({c.waitlist_to_notify} still to email): the
              free trial, a link to /pricing/trial and an unsubscribe link. Sent once per person, up to 300 per click.
              Their address is deleted 30 days later unless they start a trial.
            </div>
            <ConfirmTick disabled={!emailOn || !BILLING_LIVE || c.waitlist_to_notify === 0}>Yes, email them now</ConfirmTick>
            <button disabled={!emailOn || !BILLING_LIVE || c.waitlist_to_notify === 0} className={btn}>
              Email the early-access list
            </button>
            {!BILLING_LIVE ? <p className="w-full text-sm text-slate">Turns on once paid alerts are live (the Stripe settings are set).</p> : null}
          </form>
        </details>
      ) : null}
    </AdminShell>
  );
}

/** A subscriber's billing status in the owner's words. */
const PLAN_STATE: Record<string, string> = {
  trialing: "in free trial",
  active: "paying",
  past_due: "payment failed",
  paused: "paused",
  canceled: "canceled",
};
