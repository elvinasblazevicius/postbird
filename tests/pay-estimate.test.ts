import { describe, expect, it } from "vitest";
import { payEstimate, payEstimateLabel } from "@/lib/pay-estimate";
import { localPayForPlace, postAdjustmentForStation } from "@/lib/local-pay";
import { NET_BASE } from "@/lib/un-pay";

const un = (grade: string, country_code: string | null, city: string | null = null) => ({ grade, org_type: "UN system", country_code, city });

describe("pay estimate on cards", () => {
  it("works out a P grade from the net base and the duty station's post adjustment", () => {
    const pa = postAdjustmentForStation("CH", "Geneva")!.multiplier;
    const p = payEstimate(un("P-4", "CH", "Geneva"))!;
    expect(Math.abs(p.monthlyUsd - (NET_BASE["P-4"][0] * (1 + pa / 100)) / 12)).toBeLessThanOrEqual(50);
    expect(payEstimateLabel(p)).toMatch(/^Est\. US\$ [\d,]+\/month net$/);
  });

  it("uses the country's only entry when no city is given, and gives none when the country has several", () => {
    expect(payEstimate(un("P-3", "CH"))).not.toBeNull();
    expect(payEstimate(un("P-3", "US"))).toBeNull();
    expect(payEstimate(un("P-3", "US", "New York"))).not.toBeNull();
  });

  it("works out G and NO grades from the local scale, in dollars", () => {
    const st = localPayForPlace("KE", "Nairobi")!;
    const g5 = payEstimate(un("GS-5", "KE", "Nairobi"))!;
    expect(Math.abs(g5.monthlyUsd - st.gs!.grades["G-5"][0] / st.usdRate! / 12)).toBeLessThanOrEqual(50);
    // UNICEF numbers National Officer levels: NO-2 is NO-B.
    expect(payEstimate(un("NO-2", "KE", "Nairobi"))!.monthlyUsd).toBe(payEstimate(un("NO-B", "KE", "Nairobi"))!.monthlyUsd);
  });

  it("gives none for other employers, unknown places and grades without a UN scale", () => {
    expect(payEstimate({ ...un("P-3", "CH"), org_type: "NGO" })).toBeNull();
    expect(payEstimate(un("P-3", null))).toBeNull();
    expect(payEstimate(un("NPSA-8", "KE", "Nairobi"))).toBeNull();
    expect(payEstimate(un("AD 7", "BE", "Brussels"))).toBeNull();
  });
});
