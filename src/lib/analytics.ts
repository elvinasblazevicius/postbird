/**
 * First-party, cookieless analytics stored in the `events` table.
 * Visitors are counted with a hash of (IP + browser + date + secret) that
 * changes every day, so no IP address or long-term identifier is stored.
 */
import { createHash } from "node:crypto";
import { sharedSecret } from "@/lib/server-secret";
import { sql } from "@/lib/db";
import { clientIp } from "@/lib/rate-limit";
import { isVerifiedOwner } from "@/lib/owner-sign";

export const EVENT_TYPES = [
  "pageview", "job_view", "search", "apply_click", "alert_signup", "waitlist_signup",
  "alert_confirmed", "premium_cta_click", "plan_choice", "book_click", "partner_click",
  // Paid alerts (recorded by the Paddle webhook, with the subscriber's first-touch campaign in props.campaign).
  "trial_started", "subscription_canceled",
  // A subscription's first payment (src/lib/billing/payment-events.ts): what Admin → Overview counts paying plans from.
  "first_payment",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

const BOT_RE = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link preview|whatsapp|telegrambot|preview|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python-requests|axios|node-fetch|go-http-client/i;

export function isBot(userAgent: string | null): boolean {
  return !userAgent || BOT_RE.test(userAgent);
}

export function visitorHash(ip: string, userAgent: string): string {
  const day = new Date().toISOString().slice(0, 10);
  const secret = sharedSecret() ?? "gch";
  return createHash("sha256").update(`${day}|${ip}|${userAgent}|${secret}`).digest("hex").slice(0, 20);
}

/**
 * The visitor's internet connection for today: a one-way code made from the IP address alone (no browser),
 * the date and a secret, so it changes every day and can't be turned back into the address.
 */
export function networkHash(ip: string): string {
  const day = new Date().toISOString().slice(0, 10);
  const secret = sharedSecret() ?? "gch";
  return createHash("sha256").update(`net|${day}|${networkOf(ip)}|${secret}`).digest("hex").slice(0, 20);
}

/**
 * The connection an address belongs to: an IPv4 address itself; for IPv6, the first four groups (the /64
 * network), since each device on one home or office network gets its own IPv6 address within it.
 */
export function networkOf(ip: string): string {
  // An IPv4 address written as IPv6 ("::ffff:203.0.113.7") is that IPv4 address.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** The request being answered: whether it comes from the owner's browser, and its connection code (null outside a request, e.g. in scripts). */
async function requestInfo(): Promise<{ owner: boolean; net: string | null }> {
  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    const ip = clientIp(h);
    return { owner: isVerifiedOwner(h.get("cookie")), net: ip && ip !== "unknown" ? networkHash(ip) : null };
  } catch {
    return { owner: false, net: null };
  }
}

/**
 * Marks today's connection as the owner's (called when the owner opens the admin pages, and by the owner's
 * browsers on every page): from then on, and back to the start of the day, visits from it aren't counted,
 * which leaves out the owner's phone or other browsers on the same Wi-Fi.
 */
export async function registerOwnerNetwork(): Promise<void> {
  const { owner, net } = await requestInfo();
  if (!owner || !net) return;
  try {
    await sql`insert into owner_networks (net) values (${net}) on conflict (net) do update set seen_at = now()`;
    // The code changes daily, so only the last day's rows can carry it (events_created_at_idx finds them).
    await sql`delete from events where created_at >= now() - interval '1 day' and net = ${net}`;
    await sql`delete from owner_networks where seen_at < now() - interval '2 days'`;
  } catch (err) {
    console.warn("analytics: could not record the owner's connection", (err as Error).message);
  }
}

/** The connection codes are needed for a day only: cleared after 2 days (the scheduled clean-up). */
export async function forgetOldNetworks(): Promise<void> {
  // Bounded below, so it reads only the last few days' rows (it runs after every import); older ones were cleared before.
  await sql`update events set net = null where net is not null and created_at < now() - interval '2 days' and created_at >= now() - interval '5 days'`;
  // The owner's own connection codes go too, even when the owner hasn't visited since (as the privacy policy says).
  await sql`delete from owner_networks where seen_at < now() - interval '2 days'`;
}

export async function recordEvent(e: { type: EventType; path?: string | null; jobId?: number | null; visitor?: string | null; referrer?: string | null; props?: Record<string, unknown> | null }) {
  const { owner, net } = await requestInfo();
  // The owner's own visits, clicks and test sign-ups aren't counted, from the owner's browsers or connections.
  if (owner) return;
  try {
    await sql`
      insert into events (type, path, job_id, visitor, referrer, props, net)
      select ${e.type}, ${e.path?.slice(0, 500) ?? null}, ${e.jobId ?? null}, ${e.visitor ?? null}, ${e.referrer?.slice(0, 200) ?? null},
             ${e.props ? sql.json(e.props as never) : null}, ${net}
      where ${net}::text is null or not exists (select 1 from owner_networks where net = ${net})`;
  } catch (err) {
    console.warn("analytics: could not record event", (err as Error).message);
  }
}

const CAMPAIGN_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "msclkid", "landing", "fbclid"];

/** Keep only known campaign fields, trimmed. */
export function cleanCampaign(c: Record<string, unknown> | null | undefined): Record<string, string> | null {
  if (!c || typeof c !== "object") return null;
  const out: Record<string, string> = {};
  for (const k of CAMPAIGN_KEYS) if (typeof c[k] === "string" && c[k]) out[k] = (c[k] as string).slice(0, 120);
  return Object.keys(out).length ? out : null;
}

/** Visitor hash for server actions (same daily hash as the tracking endpoint). */
export function visitorFromHeaders(h: Headers): string | null {
  const ua = h.get("user-agent");
  if (isBot(ua)) return null;
  return visitorHash(clientIp(h), ua ?? "");
}

/** How long a Microsoft click id (msclkid) value is kept with the visit counts before it is reduced to "present". */
export const CLICK_ID_DAYS = 90;

/**
 * Privacy-policy retention, run by the scheduled clean-up: in events older than CLICK_ID_DAYS,
 * the Microsoft click id stored with consent (in the page address, msclkid=…, and in the
 * campaign tags, props.campaign.msclkid) becomes "present", so the visit still counts as an ad
 * visit but the click can no longer be identified. Returns how many events were changed.
 */
export async function reduceOldClickIds(days = CLICK_ID_DAYS): Promise<number> {
  const rows = await sql`
    update events set
      path = case when path ~* '[?&]msclkid=' then regexp_replace(path, '([?&]msclkid=)[^&]*', '\\1present', 'gi') else path end,
      props = case when props->'campaign'->>'msclkid' is not null and props->'campaign'->>'msclkid' <> 'present'
                   then jsonb_set(props, '{campaign,msclkid}', '"present"') else props end
    where created_at < now() - make_interval(days => ${days})
      and ((path ~* '[?&]msclkid=' and regexp_replace(path, '([?&]msclkid=)[^&]*', '\\1present', 'gi') <> path)
           or (props->'campaign'->>'msclkid' is not null and props->'campaign'->>'msclkid' <> 'present'))
    returning 1`;
  return rows.length;
}
