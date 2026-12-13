import { sql } from "@/lib/db";
import { requireAdmin } from "../guard";
import { A, AdminShell, fmtDateTime, StatusPill, SyncNowForm, Table, triggerWords } from "../ui";

export const dynamic = "force-dynamic";

export default async function ImportsPage({ searchParams }: { searchParams: Promise<{ started?: string }> }) {
  await requireAdmin();
  const { started } = await searchParams;
  const runs = await sql<{
    id: number; trigger: string; status: string; started_at: Date; finished_at: Date | null; feeds_total: number; feeds_failed: number;
    items_seen: number; jobs_created: number; jobs_updated: number; jobs_unchanged: number; duplicates: number; items_failed: number; jobs_expired: number; message: string | null;
  }[]>`select * from sync_runs order by id desc limit 100`;
  return (
    <AdminShell
      title="Import history"
      active="/admin/imports"
      actions={<SyncNowForm />}
    >
      {started === "github" ? (
        <p role="status" className="mb-4 rounded-lg border border-rule bg-tint px-4 py-3 text-sm text-ink">
          The full import has started on GitHub (no time limit). It appears here as a new &quot;automatic&quot; run in about 1–3 minutes; reload the page to see it.
        </p>
      ) : started === "unticked" ? (
        <p role="status" className="mb-4 rounded-lg border border-[#f0d9b5] bg-signal-bg px-4 py-3 text-sm text-ink">
          Nothing was started: tick &quot;Yes, start an import&quot; first, then press Import now.
        </p>
      ) : null}
      <Table head={["Run", "Started", "Status", "Feeds", "Items", "New", "Updated", "Duplicates", "Failed", "Closed", "Note"]}>
        {runs.map((r) => (
          <tr key={r.id} className="align-top">
            <td className="px-4 py-2"><A className="text-accent hover:underline" href={`/admin/imports/${r.id}`}>#{r.id}</A><div className="text-xs text-slate">{triggerWords(r.trigger)}</div></td>
            <td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(r.started_at)}<div className="text-xs text-slate">{r.finished_at ? `${Math.max(1, Math.round((+new Date(r.finished_at) - +new Date(r.started_at)) / 1000))} s` : "running"}</div></td>
            <td className="px-4 py-2"><StatusPill status={r.status} /></td>
            <td className="px-4 py-2 tabular-nums">{r.feeds_total - r.feeds_failed}/{r.feeds_total}</td>
            <td className="px-4 py-2 tabular-nums">{r.items_seen}</td>
            <td className="px-4 py-2 tabular-nums">{r.jobs_created}</td>
            <td className="px-4 py-2 tabular-nums">{r.jobs_updated}</td>
            <td className="px-4 py-2 tabular-nums">{r.duplicates}</td>
            <td className="px-4 py-2 tabular-nums">{r.items_failed}</td>
            <td className="px-4 py-2 tabular-nums">{r.jobs_expired}</td>
            <td className="max-w-xs px-4 py-2 text-xs text-slate">{r.message}</td>
          </tr>
        ))}
        {runs.length === 0 ? <tr><td colSpan={11} className="px-4 py-3 text-slate">No imports yet.</td></tr> : null}
      </Table>
    </AdminShell>
  );
}
