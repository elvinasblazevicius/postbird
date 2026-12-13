import type { AdInsights } from "@/lib/meta-ads";

/** Visitors and conversions per campaign, source and ad (first touch: utm_* / msclkid), as Admin → Campaigns counts them. */
export type CampaignRow = { source: string; campaign: string; content: string; visitors: number; alerts: number; waitlist: number; trialClicks: number };
export type CampaignView = Omit<CampaignRow, "source"> & { sources: string[]; campaignName: string | null; adName: string | null; spend: number | null };

/**
 * One row per campaign and ad (Facebook and Instagram visits from the same ad together), with the names
 * and spend Meta reports when META_ADS_TOKEN is set (src/lib/meta-ads.ts), and Meta ads that spent money
 * but brought no tagged visit. Best first: the lowest cost per sign-up, then the best sign-up rate.
 */
export function withAdNames(rows: CampaignRow[], ads: AdInsights): CampaignView[] {
  const merged = new Map<string, CampaignView>();
  for (const r of rows) {
    const k = `${r.campaign}|${r.content}`;
    const m = merged.get(k) ?? { campaign: r.campaign, content: r.content, visitors: 0, alerts: 0, waitlist: 0, trialClicks: 0, sources: [], campaignName: null, adName: null, spend: null };
    m.visitors += r.visitors; m.alerts += r.alerts; m.waitlist += r.waitlist; m.trialClicks += r.trialClicks;
    if (!m.sources.includes(r.source)) m.sources.push(r.source);
    merged.set(k, m);
  }
  const out = [...merged.values()];
  if (ads.ok) {
    const used = new Set<string>();
    for (const m of out) {
      const campaign = ads.rows.find((a) => a.campaignId === m.campaign);
      if (campaign) m.campaignName = campaign.campaignName;
      // utm_content is the ad's ID, or the ad set's.
      const matched = ads.rows.filter((a) => a.adId === m.content || a.adsetId === m.content);
      if (matched.length) {
        m.adName = matched.length === 1 && matched[0].adId === m.content ? matched[0].adName : matched[0].adsetName;
        m.spend = matched.reduce((n, a) => n + a.spend, 0);
        matched.forEach((a) => used.add(a.adId));
      } else if (campaign) m.spend = 0;
    }
    // Ads that spent money but brought no tagged visit in the period.
    for (const a of ads.rows) {
      if (used.has(a.adId) || a.spend <= 0) continue;
      out.push({ campaign: a.campaignId, content: a.adId, visitors: 0, alerts: 0, waitlist: 0, trialClicks: 0, sources: ["meta, no visits"], campaignName: a.campaignName, adName: a.adName, spend: a.spend });
    }
  }
  const signups = (c: CampaignView) => c.alerts + c.waitlist;
  const cost = (c: CampaignView) => (c.spend !== null && signups(c) ? c.spend / signups(c) : Infinity);
  const conv = (c: CampaignView) => (c.visitors ? signups(c) / c.visitors : 0);
  return out.sort((a, b) =>
    (signups(b) > 0 ? 1 : 0) - (signups(a) > 0 ? 1 : 0)
    || cost(a) - cost(b)
    || conv(b) - conv(a)
    || signups(b) - signups(a)
    || b.visitors - a.visitors
    || (b.spend ?? 0) - (a.spend ?? 0));
}
