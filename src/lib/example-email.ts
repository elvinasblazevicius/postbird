import type { JobListItem } from "@/lib/jobs";
import { alertEmail, weeklyEmail, type AlertGroup } from "@/lib/email-templates";
import type { Reason } from "@/lib/matching/score";
import { absoluteUrl, jobPath } from "@/lib/site";
import { EMAIL_LOGO_DATA_URI } from "@/lib/email-logo-data";

/**
 * The example email on Pricing, the trial page and the alerts page: the real email, written by the
 * same code that writes the emails people get (alertEmail / weeklyEmail in src/lib/email-templates.ts),
 * so the example can't drift from them. Only what an example needs is changed:
 * - a vacancy's link opens its page here, not /api/go (which would count it as an email click);
 * - account and unsubscribe links go to the alerts page (there is no account behind an example);
 * - every link opens in the page around the example, not inside it;
 * - on a quiet day built from the past week, the email says "in the past week", not "since yesterday's email";
 * - the logo is put in as a data: image: the sandboxed frame has no origin of its own, so the site's image rule
 *   (img-src 'self') blocks the logo's address there and it showed as a broken image.
 */

/** A sample CV's fit for the example's CV section: generic lines, about the CV, shown as a sample. */
const SAMPLE_FITS: { score: number; reasons: Reason[] }[] = [
  {
    score: 86,
    reasons: [
      { ok: true, level: "met", text: "Your degree fits the education asked for" },
      { ok: true, level: "met", text: "Your years of experience meet the minimum" },
      { ok: false, level: "check", text: "Language skills: compare with the vacancy" },
    ],
  },
  {
    score: 71,
    reasons: [
      { ok: true, level: "met", text: "Your field of work matches the role" },
      { ok: false, level: "partial", text: "Experience in the region: some, not all asked for" },
      { ok: false, level: "check", text: "Language skills: compare with the vacancy" },
    ],
  },
];

export type ExampleEmail = { subject: string; html: string };

/** The CV section's rows: the given vacancies with the sample fits (at most two). */
export function withSampleFits(jobs: JobListItem[]): JobListItem[] {
  return jobs.slice(0, SAMPLE_FITS.length).map((j, i) => ({ ...j, match_score: SAMPLE_FITS[i].score, match_reasons: SAMPLE_FITS[i].reasons }) as JobListItem);
}

/** Rewrites the real email's links for an example shown inside a page (see above). */
export function exampleLinks(html: string, jobs: JobListItem[], pastWeek: boolean): string {
  const paths = new Map(jobs.map((j) => [String(j.id), absoluteUrl(jobPath(j))]));
  const go = new RegExp(`${escapeRe(absoluteUrl("/api/go/"))}(\\d+)\\?from=[a-z]+`, "g");
  let out = html.replace(go, (m, id: string) => paths.get(id) ?? absoluteUrl("/jobs"));
  // The CV section shows a sample CV's fit, so it doesn't claim an AI check ran.
  out = out.replace("AI checked each one&#39;s requirements against your CV.", "Sample: how the fit looks for an example CV.").replace("AI checked each one's requirements against your CV.", "Sample: how the fit looks for an example CV.");
  if (pastWeek) out = out.replaceAll("since yesterday&#39;s email", "in the past week").replaceAll("since yesterday's email", "in the past week");
  // The logo as a data: image (see above); the address the real email uses stays as it is otherwise.
  out = out.replace(new RegExp(`${escapeRe(absoluteUrl("/email-logo.png"))}(\\?v=\\d+)?`, "g"), EMAIL_LOGO_DATA_URI);
  // Links open in the page around the example (the frame allows that only on a click).
  return out.replace("<head>", `<head><base target="_top">`);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The example as the real email. `groups`: the search sections (one for an example). `cv`: rows for
 * the CV section (daily only), given sample fits. `pastWeek`: built from the past week on a quiet day.
 */
export function exampleEmail(opts: { kind: "daily" | "weekly"; group: AlertGroup; cv: JobListItem[]; pastWeek: boolean; searchLabel: string }): ExampleEmail {
  const manage = absoluteUrl("/alerts");
  const cvRows = opts.kind === "daily" ? withSampleFits(opts.cv) : [];
  const built = opts.kind === "daily"
    ? alertEmail({
        groups: [opts.group],
        cv: cvRows.length ? { label: "Your CV", url: absoluteUrl("/pricing"), jobs: cvRows, total: cvRows.length } : null,
        frequency: "daily",
        accountUrl: manage,
        unsubscribeUrl: manage,
      })
    : weeklyEmail({ groups: [opts.group], search: opts.searchLabel, trialUrl: absoluteUrl("/pricing/trial"), accountUrl: manage, unsubscribeUrl: manage });
  return { subject: built.subject, html: exampleLinks(built.html, [...opts.group.jobs, ...cvRows], opts.pastWeek) };
}
