import { describe, expect, it } from "vitest";
import { withAdNames, type CampaignRow } from "@/lib/campaign-view";

const row = (source: string, campaign: string, content: string, visitors: number, alerts = 0): CampaignRow =>
  ({ source, campaign, content, visitors, alerts, waitlist: 0, trialClicks: 0 });

describe("Admin → Campaigns", () => {
  const rows = [row("fb", "111", "a1", 17, 1), row("ig", "111", "a1", 4, 2), row("fb", "111", "a2", 12), row("meta", "launch", "weekly", 7, 3)];

  it("puts Facebook and Instagram visits from the same ad in one row, best results first", () => {
    const v = withAdNames(rows, { ok: false, reason: "not-configured" });
    expect(v.map((c) => `${c.campaign}|${c.content}`)).toEqual(["launch|weekly", "111|a1", "111|a2"]);
    expect(v[1]).toMatchObject({ visitors: 21, alerts: 3, sources: ["fb", "ig"], spend: null, campaignName: null });
  });

  it("adds Meta's names and spend, sorts by cost per sign-up and lists ads that spent without visits", () => {
    const v = withAdNames(rows, {
      ok: true, currency: "USD", rows: [
        { campaignId: "111", campaignName: "UN jobs launch", adsetId: "s1", adsetName: "Europe", adId: "a1", adName: "Video A", spend: 6 },
        { campaignId: "111", campaignName: "UN jobs launch", adsetId: "s1", adsetName: "Europe", adId: "a2", adName: "Video B", spend: 9 },
        { campaignId: "111", campaignName: "UN jobs launch", adsetId: "s1", adsetName: "Europe", adId: "a3", adName: "Video C", spend: 4 },
      ],
    });
    expect(v[0]).toMatchObject({ content: "a1", campaignName: "UN jobs launch", adName: "Video A", spend: 6 }); // $2 per sign-up
    expect(v[1]).toMatchObject({ content: "weekly", spend: null }); // sign-ups, spend unknown
    expect(v.find((c) => c.content === "a3")).toMatchObject({ visitors: 0, spend: 4, sources: ["meta, no visits"] });
  });
});
