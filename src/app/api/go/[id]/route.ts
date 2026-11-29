import { sql } from "@/lib/db";
import { isBot, recordEvent, visitorFromHeaders } from "@/lib/analytics";
import { applyLinkKind } from "@/lib/apply-link";
import { countryFromHeaders } from "@/lib/visitor-country";
import { absoluteUrl, jobPath, parseId } from "@/lib/site";

export const dynamic = "force-dynamic";

/** Which email a click came from ("alert", "digest", "closing"), as the email's link says. */
const FROM = new Set(["alert", "digest", "closing"]);

/**
 * A vacancy link in our emails: counts the click as an apply click from email, then sends the
 * reader straight to the employer's vacancy. When the stored link is only the employer's careers
 * home page (it wouldn't show the vacancy), or the listing has no link or is gone, the reader gets
 * the vacancy's page here instead. Only stored links are followed, never an address in the query.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  const from = new URL(req.url).searchParams.get("from");
  const rows = id
    ? await sql<{ id: number; slug: string; title: string; apply_url: string | null }[]>`
        select id, slug, title, apply_url from jobs where id = ${id}`.catch(() => [])
    : [];
  const job = rows[0];
  const employer = job?.apply_url && /^https?:\/\//i.test(job.apply_url) && applyLinkKind(job.apply_url, job.title) !== "homepage" ? job.apply_url : null;
  const location = employer ?? (job ? absoluteUrl(jobPath(job)) : absoluteUrl("/jobs"));
  // Mail scanners open links too; known bots aren't counted.
  if (job && !isBot(req.headers.get("user-agent"))) {
    const country = countryFromHeaders(req.headers);
    await recordEvent({
      type: employer ? "apply_click" : "job_view",
      jobId: job.id,
      path: jobPath(job),
      visitor: visitorFromHeaders(req.headers),
      props: { via: "email", ...(from && FROM.has(from) ? { email: from } : {}), ...(country ? { country } : {}) },
    });
  }
  return new Response(null, {
    status: 302,
    headers: { location, "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer-when-downgrade" },
  });
}
