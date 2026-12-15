import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { findByManageToken } from "@/lib/account";
import { ACCOUNT_COOKIE } from "@/lib/account-session";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { changeSavedJobs, cleanSavedJob, listSavedJobs, MAX_SAVED_JOBS, withClosed } from "@/lib/saved-jobs";

export const dynamic = "force-dynamic";

/**
 * The signed-in person's saved vacancies (src/lib/saved-jobs.ts), for the browser
 * (src/components/job-tools.tsx). The account comes from the sign-in cookie only.
 *   GET   the list
 *   POST  { upsert: [saved vacancy, …], remove: [vacancy number, …] }, then the list
 * 401 when not signed in (or the account link has since been replaced).
 */
async function account() {
  const token = (await cookies()).get(ACCOUNT_COOKIE)?.value;
  return token ? findByManageToken(token) : null;
}

const noStore = { "Cache-Control": "no-store" };

export async function GET() {
  const acct = await account();
  if (!acct) return NextResponse.json({ error: "not signed in" }, { status: 401, headers: noStore });
  return NextResponse.json({ jobs: await withClosed(await listSavedJobs(acct.id)) }, { headers: noStore });
}

export async function POST(req: Request) {
  // Only this site's own pages may change the list (the cookie is also SameSite=Lax).
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) return NextResponse.json({ error: "bad origin" }, { status: 403 });
  const allowed = await rateLimit(`saved-jobs|${clientIp(req.headers)}`, 120, 600).catch(() => true);
  if (!allowed) return NextResponse.json({ error: "too many requests" }, { status: 429 });
  const acct = await account();
  if (!acct) return NextResponse.json({ error: "not signed in" }, { status: 401, headers: noStore });
  const body = (await req.json().catch(() => null)) as { upsert?: unknown; remove?: unknown } | null;
  const upsertRaw = Array.isArray(body?.upsert) ? body.upsert.slice(0, MAX_SAVED_JOBS) : [];
  const upsert = upsertRaw.map(cleanSavedJob).filter((x) => x !== null);
  const remove = (Array.isArray(body?.remove) ? body.remove.slice(0, MAX_SAVED_JOBS) : []).filter((x): x is number => Number.isSafeInteger(x) && x > 0);
  if (upsert.length !== upsertRaw.length) return NextResponse.json({ error: "bad vacancy" }, { status: 400 });
  return NextResponse.json({ jobs: await withClosed(await changeSavedJobs(acct.id, upsert, remove)) }, { headers: noStore });
}
