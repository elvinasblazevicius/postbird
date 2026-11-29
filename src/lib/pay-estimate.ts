/**
 * An estimate of what a UN vacancy pays, for its card: net pay a month in US dollars at the first
 * step of the grade, before allowances, from the pay data the salary guides use.
 *  - Professional and Director grades (P-1 to D-2): the worldwide net base salary plus the duty
 *    station's post adjustment (src/lib/un-pay.ts).
 *  - General Service and National Officer grades: the duty station's local scale
 *    (src/lib/local-pay.ts), in dollars at the UN operational rate.
 * Only for UN system employers (an NGO's "P-2" is not the UN scale), and only when the duty station
 * can be told: a country with several post adjustment entries and no city gives no estimate.
 */
import { localPayForPlace, inUsd, postAdjustmentCountries, postAdjustmentForStation } from "@/lib/local-pay";
import { NET_BASE, POST_ADJUSTMENT } from "@/lib/un-pay";

export type PayEstimate = {
  /** Net US dollars a month, rounded. */
  monthlyUsd: number;
  /** What the figure is, for a tooltip or a note. */
  basis: string;
};

type EstimateJob = { grade: string | null | undefined; org_type?: string | null; country_code: string | null | undefined; city: string | null | undefined };

/** "NO-2" (UNICEF's numbering) → "NO-B"; "GS-5" → "G-5". */
function localGradeKey(grade: string): string | null {
  const g = grade.toUpperCase().replace(/\s+/g, "");
  const gs = g.match(/^GS?-?([1-7])$/);
  if (gs) return `G-${gs[1]}`;
  const no = g.match(/^NO-?([A-E1-5])$/);
  if (no) return `NO-${/\d/.test(no[1]) ? "ABCDE"[Number(no[1]) - 1] : no[1]}`;
  return null;
}

/** The post adjustment for a vacancy's place: its city's entry, or the country's only one. */
function postAdjustmentFor(code: string, city: string | null | undefined): number | null {
  const c = city?.trim();
  if (c) {
    const hit = postAdjustmentForStation(code, c);
    if (hit) return hit.multiplier;
  }
  const inCountry = POST_ADJUSTMENT.filter((p) => postAdjustmentCountries(p.place).includes(code));
  return inCountry.length === 1 ? inCountry[0].multiplier : null;
}

const round = (n: number) => (n >= 2000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);

export function payEstimate(job: EstimateJob): PayEstimate | null {
  if (job.org_type !== "UN system" || !job.grade || !job.country_code) return null;
  const code = job.country_code.toUpperCase();
  const grade = job.grade.toUpperCase().replace(/\s+/g, "");

  const base = NET_BASE[grade];
  if (base && /^(P|D)-/.test(grade)) {
    const multiplier = postAdjustmentFor(code, job.city);
    if (multiplier === null) return null;
    return {
      monthlyUsd: round((base[0] * (1 + multiplier / 100)) / 12),
      basis: `Estimate: ${grade} net base salary at the first step plus this duty station's post adjustment (${multiplier}%), before allowances`,
    };
  }

  const key = localGradeKey(grade);
  if (!key) return null;
  const station = localPayForPlace(code, job.city);
  const scale = key.startsWith("NO-") ? station?.no : station?.gs;
  const lo = scale?.grades[key]?.[0];
  if (!station || lo === undefined) return null;
  const usd = station.currency === "USD" ? lo : inUsd(lo, station);
  if (usd === null) return null;
  return {
    monthlyUsd: round(usd / 12),
    basis: `Estimate: ${key} net salary at the first step on the ${station.station} local scale, in US dollars at the UN rate, before allowances`,
  };
}

/** "Est. US$ 7,900/month net". */
export function payEstimateLabel(p: PayEstimate): string {
  return `Est. US$ ${p.monthlyUsd.toLocaleString("en-US")}/month net`;
}
