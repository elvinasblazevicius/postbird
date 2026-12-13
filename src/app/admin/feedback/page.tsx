import { sql } from "@/lib/db";
import { approveTestimonialAction } from "../actions";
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
  const isNew = (at: Date) => !seenBefore || new Date(at).getTime() > seenBefore.getTime();
  const rows = await sql<{ id: number; kind: string; message: string; email: string | null; page: string | null; created_at: Date; display_name: string | null; quote_ok: boolean; approved_at: Date | null }[]>`
    select id::int as id, kind, message, email, page, created_at, display_name, quote_ok, approved_at from feedback order by created_at desc limit 300`;
  return (
    <AdminShell title="Feedback" active="/admin/feedback">
      <p className="text-sm text-slate">
        Messages from the &ldquo;Suggest a feature&rdquo;, Contact and &ldquo;Share your experience&rdquo; pages, each also emailed to the contact address.
        An experience its author agreed to have quoted can be shown on the home and pricing pages: press &ldquo;Show on site&rdquo;. Nothing else is ever shown.
      </p>
      {rows.some((r) => isNew(r.created_at)) ? (
        <p className="mt-3 text-sm font-medium text-ink" role="status">{rows.filter((r) => isNew(r.created_at)).length} new since you last opened this page.</p>
      ) : null}
      <div className="mt-4">
        <Table stack head={["When", "About", "Message", "Reply to", "Page"]}>
          {rows.map((r) => (
            <tr key={r.id} className="align-top">
              <td className="whitespace-nowrap px-4 py-3 text-slate">
                {fmtDateTime(r.created_at)}
                {isNew(r.created_at) ? <span className="ml-2 inline-block rounded bg-[#fde8e8] px-1.5 py-0.5 text-xs font-semibold text-[#9b1c1c]">New</span> : null}
              </td>
              <td className="px-4 py-3">{KIND[r.kind] ?? r.kind}</td>
              <td className="max-w-lg whitespace-pre-wrap px-4 py-3 text-ink max-sm:!whitespace-pre-wrap">
                {r.message}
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
        {rows.length === 0 ? <p className="mt-3 text-sm text-slate">No messages yet.</p> : null}
      </div>
    </AdminShell>
  );
}
