/**
 * Names and spend of the site's Meta (Facebook/Instagram) ads, for Admin → Campaigns (server only).
 * The ads link here with Meta's IDs in utm_campaign / utm_content, so the admin page asks Meta's
 * Marketing API which campaign, ad set and ad each ID is, and what it spent in the period shown.
 * Needs META_ADS_TOKEN (a token with the ads_read permission only) and META_AD_ACCOUNT_ID
 * ("act_123…" or just the number). Without them, or if Meta doesn't answer within a few seconds,
 * the table shows the IDs without names or spend.
 */
const API_VERSION = "v21.0";

export type AdInsight = { campaignId: string; campaignName: string; adsetId: string; adsetName: string; adId: string; adName: string; spend: number };
export type AdInsights = { ok: true; rows: AdInsight[]; currency: string } | { ok: false; reason: "not-configured" | "error"; message?: string };

/** Spend per ad between two dates (YYYY-MM-DD, both included, in the ad account's time zone). */
export async function metaAdInsights(since: string, until: string): Promise<AdInsights> {
  const token = process.env.META_ADS_TOKEN;
  const account = process.env.META_AD_ACCOUNT_ID?.trim().replace(/^act_/, "");
  if (!token || !account || !/^\d+$/.test(account)) return { ok: false, reason: "not-configured" };
  try {
    const params = new URLSearchParams({
      level: "ad",
      fields: "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,account_currency",
      time_range: JSON.stringify({ since, until }),
      limit: "500",
    });
    const res = await fetch(`https://graph.facebook.com/${API_VERSION}/act_${account}/insights?${params}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as { data?: Record<string, string>[]; error?: { message?: string } };
    if (!res.ok || !data.data) return { ok: false, reason: "error", message: data.error?.message?.slice(0, 160) ?? `HTTP ${res.status}` };
    const rows = data.data.map((d) => ({
      campaignId: d.campaign_id ?? "", campaignName: d.campaign_name ?? "", adsetId: d.adset_id ?? "", adsetName: d.adset_name ?? "",
      adId: d.ad_id ?? "", adName: d.ad_name ?? "", spend: Number(d.spend ?? 0) || 0,
    }));
    return { ok: true, rows, currency: data.data[0]?.account_currency ?? "USD" };
  } catch (e) {
    return { ok: false, reason: "error", message: (e as Error).message.slice(0, 160) };
  }
}
