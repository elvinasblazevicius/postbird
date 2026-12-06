import { sql } from "@/lib/db";
import { isEmailConfigured } from "@/lib/email";
import { BILLING_LIVE } from "@/lib/billing/live";
import { adminCancelPlanAction, endGiftPlanAction, giftPlanAction, notifyWaitlistAction, resendConfirmationsAction, sendDigestNowAction } from "../actions";
import { isLiveStatus } from "@/lib/billing/statuses";
import { requireAdmin } from "../guard";
import { AdminShell, Card, fmtDateTime, Stat, StatusPill, Table } from "../ui";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ msg?: string; q?: string }> };

export default async function SubscribersPage({ searchParams }: Props) {
  await requireAdmin();
  const { msg, q: rawQ } = await searchParams;
  const q = (rawQ ?? "").trim().toLowerCase().slice(0, 120);
  const [[c], recent, digests] = await Promise.all([
    sql<{ alerts: number; weekly: number; pending: number; waitlist: number; waitlist_all: number; waitlist_to_notify: number; unsub: number; total: number }[]>`
      select count(*) filter (where status = 'confirmed' and wants_alerts)::int as alerts,
             count(*) filter (where status = 'confirmed' and weekly_email and billing_status not in ('trialing', 'active', 'past_due', 'paused'))::int as weekly,
             count(*) filter (where status = 'confirmed' and premium_waitlist and waitlist_notified_at is null
                                and billing_status not in ('trialing', 'active', 'past_due', 'paused'))::int as waitlist_to_notify,
             count(*) filter (where status = 'pending')::int as pending,
             count(*) filter (where status = 'confirmed' and premium_waitlist)::int as waitlist,
             count(*) filter (where premium_waitlist and status <> 'unsubscribed')::int as waitlist_all,
             count(*) filter (where status = 'unsubscribed')::int as unsub,
             count(*)::int as total
      from subscribers`,
    sql<{ id: number; email: string; status: string; wants_alerts: boolean; premium_waitlist: boolean; billing_status: string | null; plan_interval: string | null; source: string | null; created_at: Date; preferences: Record<string, string>; waitlist_note: string | null; has_sub: boolean; trial_ends_at: Date | null; plan_gift: boolean }[]>`
      select id::int as id, email, status, wants_alerts, premium_waitlist, billing_status, plan_interval, source, created_at, preferences, waitlist_note,
             paddle_subscription_id is not null as has_sub, trial_ends_at, plan_gift
      from subscribers ${q ? sql`where email like ${`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}` : sql``}
      order by id desc limit 100`,
    sql<{ period_key: string; status: string; recipients: number; sent: number; failed: number; jobs_included: number; started_at: Date; message: string | null }[]>`
      select period_key, status, recipients, sent, failed, jobs_included, started_at, message from digests order by id desc limit 8`,
  ]);
  const emailOn = isEmailConfigured();

  return (
    <AdminShell title="Subscribers" active="/admin/subscribers">
      {msg ? <Card className="mb-6 text-sm text-ink">{msg === "email-not-configured" ? "Email isn't set up yet (RESEND_API_KEY missing)." : decodeURIComponent(msg).replace(/-/g, " ")}</Card> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Confirmed alert subscribers" value={c.alerts} hint={`${c.weekly} get the free weekly email`} />
        <Stat label="Premium waitlist (confirmed)" value={c.waitlist} hint={`${c.waitlist_all} including unconfirmed`} />
        <Stat label="Awaiting confirmation" value={c.pending} />
        <Stat label="Unsubscribed" value={c.unsub} hint={`${c.total} addresses in total`} />
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <form action={resendConfirmationsAction}>
          <button disabled={!emailOn} className="rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-medium text-ink hover:bg-mist disabled:opacity-50">Send confirmation emails to unconfirmed sign-ups</button>
        </form>
        <form action={sendDigestNowAction}>
          <button disabled={!emailOn} className="rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-medium text-ink hover:bg-mist disabled:opacity-50">Send this week&apos;s free weekly email now</button>
        </form>
        <a href="/admin/subscribers/export" className="rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-medium text-ink hover:bg-mist">Download CSV</a>
      </div>

      <form action={notifyWaitlistAction} className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-rule bg-paper p-4">
        <div className="text-sm text-ink">
          <strong>Email the early-access list: alerts are open.</strong>{" "}
          One email to each confirmed early-access member not on a plan ({c.waitlist_to_notify} still to email): the
          free trial, a link to /pricing/trial and an unsubscribe link. Sent once per person, up to 300 per click.
          Their address is deleted 30 days later unless they start a trial.
        </div>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" name="confirm" required disabled={!emailOn || !BILLING_LIVE || c.waitlist_to_notify === 0} /> Yes, email them now
        </label>
        <button disabled={!emailOn || !BILLING_LIVE || c.waitlist_to_notify === 0} className="rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-medium text-ink hover:bg-mist disabled:opacity-50">
          Email the early-access list
        </button>
        {!BILLING_LIVE ? <p className="w-full text-sm text-slate">Turns on once paid alerts are live (the Paddle settings are set).</p> : null}
      </form>
      <form action={giftPlanAction} className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-rule bg-paper p-4">
        <div className="w-full text-sm text-ink">
          <strong>Give a free plan.</strong> Premium (daily alerts, closing reminders, CV matching), free for as long as you like, with no card and nothing
          charged. They get an email saying so, with the link to their account (someone new confirms their address first). End it
          below at any time.
        </div>
        <label className="text-sm text-ink" htmlFor="gift-email">Their email</label>
        <input id="gift-email" name="email" type="email" required placeholder="name@example.com" className="min-h-10 w-72 rounded-lg border border-rule bg-paper px-3 text-sm" />
        <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" name="confirm" required disabled={!emailOn} /> Give them a free plan</label>
        <button disabled={!emailOn} className="rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-medium text-ink hover:bg-mist disabled:opacity-50">Give free plan</button>
      </form>
      {!emailOn ? <p className="mt-2 text-sm text-slate">Email buttons turn on once RESEND_API_KEY is set and your domain is verified in Resend.</p> : null}

      <h2 className="mt-10 text-xl font-semibold text-ink">Free weekly emails</h2>
      <p className="mt-1 text-sm text-slate">Sent on Mondays by the daily scheduled job: each free subscriber gets the past week&apos;s new matches for their one search, or nothing. Recipients = subscribers with matches.</p>
      <div className="mt-3">
        <Table head={["Week", "Status", "Recipients", "Sent", "Failed", "New jobs", "Started", "Note"]}>
          {digests.map((d) => (
            <tr key={d.period_key}>
              <td className="px-4 py-2">{d.period_key}</td><td className="px-4 py-2"><StatusPill status={d.status} /></td>
              <td className="px-4 py-2 tabular-nums">{d.recipients}</td><td className="px-4 py-2 tabular-nums">{d.sent}</td><td className="px-4 py-2 tabular-nums">{d.failed}</td>
              <td className="px-4 py-2 tabular-nums">{d.jobs_included}</td><td className="px-4 py-2">{fmtDateTime(d.started_at)}</td><td className="px-4 py-2 text-xs text-slate">{d.message}</td>
            </tr>
          ))}
          {digests.length === 0 ? <tr><td colSpan={8} className="px-4 py-3 text-slate">No weekly emails sent yet.</td></tr> : null}
        </Table>
      </div>

      <h2 className="mt-10 text-xl font-semibold text-ink">{q ? `Subscribers matching “${q}”` : "Latest sign-ups"}</h2>
      <form className="mt-3 flex flex-wrap items-center gap-2" action="/admin/subscribers">
        <label className="text-sm text-ink" htmlFor="sub-q">Find by email</label>
        <input id="sub-q" name="q" defaultValue={q} placeholder="name@example.com or part of it" className="min-h-10 w-72 rounded-lg border border-rule bg-paper px-3 text-sm" />
        <button className="rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-medium text-ink hover:bg-mist">Find</button>
        {q ? <a href="/admin/subscribers" className="text-sm text-accent underline">Show latest</a> : null}
      </form>
      <p className="mt-2 text-sm text-slate">
        To cancel a plan a subscriber asked to cancel: find them, choose when, tick the box and press Cancel plan. &ldquo;At the end of the
        period&rdquo; stops renewal with no further charge (a free trial just ends); &ldquo;Now&rdquo; ends it at once. Refunds are made in the Paddle dashboard.
      </p>
      <div className="mt-3">
        <Table head={["Email", "Status", "Wants", "Source", "Premium interests", "Joined", "Plan"]}>
          {recent.map((s) => (
            <tr key={s.email} className="align-top">
              <td className="px-4 py-2">{s.email}</td>
              <td className="px-4 py-2"><StatusPill status={s.status} /></td>
              <td className="px-4 py-2">{s.plan_gift && s.billing_status === "active" ? "daily alerts: free plan (given by you)" : s.billing_status && s.billing_status !== "none"
                ? `paid alerts: ${s.billing_status === "trialing" ? "in trial" : s.billing_status}${s.plan_interval ? ` (${s.plan_interval === "quarter" ? "3 months" : "monthly"})` : ""}`
                : [s.wants_alerts && "weekly email", s.premium_waitlist && "early access"].filter(Boolean).join(", ")}</td>
              <td className="px-4 py-2 text-slate">{s.source ?? "—"}</td>
              {/* A saved search is one long string without spaces ("q=…&org=…"): it wraps inside its own column instead of running over the date. */}
              <td className="min-w-[12rem] max-w-xs px-4 py-2 text-xs text-slate [overflow-wrap:anywhere]">
                {Object.entries(s.preferences ?? {}).filter(([k]) => ["keywords", "organizations", "locations", "search", "remind_job"].includes(k)).map(([k, v]) => `${k}: ${v}`).join(" | ")}
                {s.waitlist_note ? <div className="mt-1 text-ink">“{s.waitlist_note}”</div> : null}
              </td>
              <td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(s.created_at)}</td>
              <td className="px-4 py-2">
                {s.has_sub && isLiveStatus(s.billing_status) ? (
                  <form action={adminCancelPlanAction} className="flex min-w-[14rem] flex-col gap-1.5 text-xs text-ink">
                    <input type="hidden" name="id" value={s.id} />
                    <select name="when" className="rounded border border-rule bg-paper px-2 py-1">
                      <option value="period">At the end of the period{s.billing_status === "trialing" ? " (trial ends, no charge)" : " (no further charge)"}</option>
                      <option value="now">Now</option>
                    </select>
                    <label className="flex items-center gap-1.5"><input type="checkbox" name="confirm" required /> They asked to cancel</label>
                    <button className="self-start rounded-lg border border-rule bg-paper px-3 py-1.5 font-medium hover:border-red-700 hover:text-red-700">Cancel plan</button>
                  </form>
                ) : s.plan_gift && !s.has_sub ? (
                  <form action={endGiftPlanAction} className="flex min-w-[12rem] flex-col gap-1.5 text-xs text-ink">
                    <input type="hidden" name="id" value={s.id} />
                    <label className="flex items-center gap-1.5"><input type="checkbox" name="confirm" required /> End their free plan</label>
                    <button className="self-start rounded-lg border border-rule bg-paper px-3 py-1.5 font-medium hover:border-red-700 hover:text-red-700">End free plan</button>
                  </form>
                ) : <span className="text-xs text-slate">—</span>}
              </td>
            </tr>
          ))}
          {recent.length === 0 ? <tr><td colSpan={7} className="px-4 py-3 text-slate">{q ? "No subscriber matches." : "No sign-ups yet."}</td></tr> : null}
        </Table>
      </div>
    </AdminShell>
  );
}
