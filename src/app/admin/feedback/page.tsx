import { sql } from "@/lib/db";
import { approveTestimonialAction, notSpamAction } from "../actions";
import { markFeedbackSeen } from "../feedback-seen";
import { requireAdmin } from "../guard";
import { AdminShell, fmtDateTime, Table } from "../ui";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { feature: "Feature", problem: "Problem", other: "Other", contact: "Contact form", testimonial: "Experience", cancel: "Cancel reason" };

/** Messages from /feedback, newest first. Opening the page marks them as read (the count on the admin's navigation). */
export default async function AdminFeedbackPage() {
  await requireAdmin();
  // When this page was opened before: what arrived since is marked "New" this once. A failure here only loses the marks.
  const seenBefore = await markFeedbackSeen().catch(() => null);
  const isNew = (id: number) => seenBefore === null || id > seenBefore;
  // Two lists, so a flood of spam can't push real messages off this page. (to_jsonb: also before migration 070 is applied.)
  type Row = { id: number; kind: string; message: string; email: string | null; page: string | null; created_at: Date; display_name: string | null; quote_ok: boolean; approved_at: Date | null; spam: boolean };
  const list = (spam: boolean, limit: number) => sql<Row[]>`
    select id::int as id, kind, message, email, page, created_at, display_name, quote_ok, approved_at, ${spam}::boolean as spam
    from feedback where coalesce((to_jsonb(feedback)->>'spam')::boolean, false) = ${spam} order by created_at desc limit ${limit}`;
  const [wanted, spam] = await Promise.all([list(false, 300), list(true, 100)]);
  const newSpam = spam.filter((r) => isNew(r.id)).length;
  const table = (rows: Row[]) => (
    <Table stack head={["When", "About", "Message", "Reply to", "Page"]}>
      {rows.map((r) => (
        <tr key={r.id} className="align-top">
          <td className="whitespace-nowrap px-4 py-3 text-slate">
            {fmtDateTime(r.created_at)}
            {isNew(r.id) ? <span className="ml-2 inline-block rounded bg-[#fde8e8] px-1.5 py-0.5 text-xs font-semibold text-[#9b1c1c]">New</span> : null}
          </td>
          <td className="px-4 py-3">{KIND[r.kind] ?? r.kind}</td>
          <td className="max-w-lg whitespace-pre-wrap px-4 py-3 text-ink max-sm:!whitespace-pre-wrap">
            {r.message}
            {r.spam ? (
              <form action={notSpamAction} className="mt-2">
                <input type="hidden" name="id" value={r.id} />
                <button className="rounded-md border border-rule px-3 py-1.5 text-sm font-semibold text-ink hover:bg-mist max-sm:min-h-11">Not spam</button>
              </form>
            ) : null}
            {r.kind === "testimonial" ? (
              <div className="mt-2 text-xs text-slate">
                {r.display_name ? <>Name to show: {r.display_name} · </> : null}
                {r.quote_ok ? "May be quoted" : "Not for quoting"}
                {r.quote_ok && r.display_name ? (
                  <form action={approveTestimonialAction} className="mt-2">
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="show" value={r.approved_at ? "0" : "1"} />
                    <button className={`rounded-md px-3 py-1.5 text-sm font-semibold max-sm:min-h-11 ${r.approved_at ? "border border-rule text-ink hover:bg-mist" : "bg-brand text-white hover:bg-accent"}`}>
                      {r.approved_at ? "Shown on site: hide" : "Show on site"}
                    </button>
                  </form>
                ) : null}
              </div>
            ) : null}
          </td>
          <td data-label="Reply to" className="px-4 py-3 text-slate">{r.email ?? "—"}</td>
          <td data-label="Page" className="px-4 py-3 text-slate">{r.page ?? "—"}</td>
        </tr>
      ))}
    </Table>
  );
  return (
    <AdminShell title="Feedback" active="/admin/feedback">
      <p className="text-sm text-slate">
        Messages from the &ldquo;Suggest a feature&rdquo;, Contact and &ldquo;Share your experience&rdquo; pages, each also emailed to the contact address.
        An experience its author agreed to have quoted can be shown on the home and pricing pages: press &ldquo;Show on site&rdquo;. Nothing else is ever shown.
      </p>
      {wanted.some((r) => isNew(r.id)) ? (
        <p className="mt-3 text-sm font-medium text-ink" role="status">{wanted.filter((r) => isNew(r.id)).length} new since you last opened this page.</p>
      ) : null}
      <div className="mt-4">
        {table(wanted)}
        {wanted.length === 0 ? <p className="mt-3 text-sm text-slate">No messages yet.</p> : null}
        {spam.length ? (
          <details className="mt-8" open={newSpam > 0}>
            <summary className="cursor-pointer py-2 text-sm font-semibold text-ink">Suspected spam ({spam.length}{newSpam ? `, ${newSpam} new` : ""})</summary>
            <p className="mb-3 text-sm text-slate">Not emailed and not counted as new. If one is a real message, press &ldquo;Not spam&rdquo;: it moves up to the list.</p>
            {table(spam)}
          </details>
        ) : null}
      </div>
    </AdminShell>
  );
}
