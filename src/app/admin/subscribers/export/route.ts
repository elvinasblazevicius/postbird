import { cookies } from "next/headers";
import { ADMIN_COOKIE, verifyAdminSession } from "@/lib/admin-auth";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  // Prevent spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/**
 * The file's columns. billing_status: none, trialing, active, past_due, paused or canceled; plan_interval: month or
 * quarter (empty without a plan); plan_gift: true for a free plan given by the owner; email_problem: bounced or
 * complained (reported as spam), with its time, empty when the address works.
 */
const SUBSCRIBER_CSV_COLUMNS = ["email", "status", "email_problem", "email_problem_at", "wants_alerts", "premium_waitlist", "plan", "billing_status", "plan_interval", "plan_gift", "source", "preferences", "waitlist_note", "attribution", "created_at", "confirmed_at", "unsubscribed_at"];

export async function GET() {
  if (!(await verifyAdminSession((await cookies()).get(ADMIN_COOKIE)?.value))) {
    return new Response("Unauthorized", { status: 401, headers: { "cache-control": "no-store" } });
  }
  const rows = await sql<Record<string, unknown>[]>`
    select email, status, email_problem, email_problem_at, wants_alerts, premium_waitlist, plan, billing_status, plan_interval, plan_gift, source, preferences, waitlist_note, attribution, created_at, confirmed_at, unsubscribed_at
    from subscribers order by id`;
  const head = SUBSCRIBER_CSV_COLUMNS;
  const body = [head.join(","), ...rows.map((r) => head.map((h) => csvCell(r[h] instanceof Date ? (r[h] as Date).toISOString() : r[h])).join(","))].join("\n");
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="subscribers-${new Date().toISOString().slice(0, 10)}.csv"`,
      // Personal data: never store in browser or CDN caches.
      "cache-control": "no-store",
    },
  });
}
