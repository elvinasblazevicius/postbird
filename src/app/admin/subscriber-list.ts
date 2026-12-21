/**
 * Admin → Subscribers: the list, by page, with its filters. Server only; tested in tests/integration/admin-insights.test.ts.
 */
import { sql } from "@/lib/db";

/**
 * The "Email confirmed?" filter: the three address states, and "problem": an address that bounced for good or
 * reported our email as spam (email_problem, set by the Resend webhook; migration 055).
 */
export const SUBSCRIBER_STATUSES = ["confirmed", "pending", "unsubscribed", "problem"] as const;
export type SubscriberStatus = (typeof SUBSCRIBER_STATUSES)[number];
/** The same words wherever an address state is shown: the filter, the list and its pills. */
export const STATUS_WORDS: Record<string, string> = { confirmed: "confirmed", pending: "awaiting confirmation", unsubscribed: "unsubscribed", problem: "email problem" };
/** An email problem in the owner's words. */
export const EMAIL_PROBLEM_WORDS: Record<string, string> = { bounced: "Bounced", complained: "Reported as spam" };

/** The plan filter's choices, in the owner's words, each with its test on a subscriber row. */
export const PLAN_FILTERS = [
  { key: "free", label: "Free (no plan)" },
  { key: "trial", label: "In free trial" },
  { key: "paying", label: "Paying" },
  { key: "overdue", label: "Payment overdue or paused" },
  { key: "canceled", label: "Plan canceled" },
  { key: "gift", label: "Free plan given by you" },
] as const;
export type PlanFilter = (typeof PLAN_FILTERS)[number]["key"];

const planTest = (plan: PlanFilter) =>
  plan === "trial" ? sql`billing_status = 'trialing'`
  : plan === "paying" ? sql`billing_status = 'active' and not plan_gift`
  : plan === "overdue" ? sql`billing_status in ('past_due', 'paused')`
  : plan === "canceled" ? sql`billing_status = 'canceled'`
  : plan === "gift" ? sql`billing_status = 'active' and plan_gift`
  : sql`billing_status = 'none'`;

export const SUBSCRIBERS_PER_PAGE = 50;

export type SubscriberRow = {
  id: number; email: string; status: string; wants_alerts: boolean; premium_waitlist: boolean; billing_status: string | null; plan_interval: string | null;
  source: string | null; created_at: Date; preferences: Record<string, string> | null; searches: string[];
  email_problem: string | null; email_problem_at: Date | null; waitlist_note: string | null; has_sub: boolean; trial_ends_at: Date | null; plan_gift: boolean;
  /** "Delete when the plan ends" was asked for (migration 069); `plan_ends_at`: when the running plan ends without renewing. */
  delete_requested_at: Date | null; plan_ends_at: Date | null;
};

export const isSubscriberStatus = (v: unknown): v is SubscriberStatus => (SUBSCRIBER_STATUSES as readonly unknown[]).includes(v);
export const isPlanFilter = (v: unknown): v is PlanFilter => PLAN_FILTERS.some((p) => p.key === v);

/** One page of subscribers, newest first, and how many match in all. `q`: part of an email address. */
export async function listSubscribers(opts: { q?: string; status?: SubscriberStatus | null; plan?: PlanFilter | null; page?: number; perPage?: number }): Promise<{ rows: SubscriberRow[]; total: number; page: number; pages: number }> {
  const perPage = opts.perPage ?? SUBSCRIBERS_PER_PAGE;
  const q = (opts.q ?? "").trim().toLowerCase().slice(0, 120);
  const where = sql`
    ${q ? sql`email like ${`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}` : sql`true`}
    and ${opts.status === "problem" ? sql`email_problem is not null` : opts.status ? sql`status = ${opts.status}` : sql`true`}
    and ${opts.plan ? planTest(opts.plan) : sql`true`}`;
  const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from subscribers where ${where}`;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1) || 1), pages);
  const rows = await sql<SubscriberRow[]>`
    select s.id::int as id, s.email, s.status, s.wants_alerts, s.premium_waitlist, s.billing_status, s.plan_interval, s.source, s.created_at, s.preferences, s.waitlist_note,
           s.paddle_subscription_id is not null as has_sub, s.trial_ends_at, s.plan_gift, s.email_problem, s.email_problem_at,
           s.delete_requested_at, coalesce(s.cancel_at, case when s.billing_status = 'trialing' then coalesce(s.trial_ends_at, s.current_period_end) else s.current_period_end end) as plan_ends_at,
           coalesce((select array_agg(ss.search order by ss.id) from saved_searches ss where ss.subscriber_id = s.id), '{}') as searches
    from subscribers s where ${where}
    order by s.id desc limit ${perPage} offset ${(page - 1) * perPage}`;
  return { rows, total, page, pages };
}

/**
 * Subscribers on a plan (free trial, paying, payment overdue or paused) whose address bounced or reported our email
 * as spam: they pay, or are about to, for alerts that no longer reach them.
 */
export async function planEmailProblems(): Promise<number> {
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from subscribers
    where email_problem is not null and billing_status in ('trialing', 'active', 'past_due', 'paused') and not plan_gift`;
  return r.n;
}
