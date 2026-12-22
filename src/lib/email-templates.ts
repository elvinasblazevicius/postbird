import siteConfig from "@site-config";
import type { JobListItem } from "@/lib/jobs";
import { BILLING_LIVE } from "@/lib/billing/live";
import { CARD_STATEMENT_LINE, EMAIL_TAX_NOTE, planDescription } from "@/lib/early-access-copy";
import { displayGrade, localOnlyShort } from "@/lib/grades";
import { absoluteUrl, daysUntil, formatDate, formatShortDate, isLastHours, locationLabel, NOT_SPECIFIED } from "@/lib/site";
import { freeCheckPreview, freeCheckScope, freeCheckVerdict } from "@/lib/matching/free-check-text";
import { fitLabel, matchSteps, type Reason } from "@/lib/matching/score";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Email colours: the site's, written out (email clients don't read CSS variables). */
const C = { ink: "#0e1b2c", slate: "#566476", rule: "#e3e8ee", page: "#f4f6f9", brand: siteConfig.colors.brand, accent: siteConfig.colors.accent };
/** The site's own sans-serif stack: emails match the site's headings and text. */
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

/**
 * Every email: a white card on a light page, the logo and name at the top (a thin brand-blue bar
 * above them), the body, and a quiet footer. `preheader`: the line inboxes show after the subject.
 */
function layout(title: string, bodyHtml: string, footerHtml: string, preheader = ""): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.page};font-family:${FONT};color:${C.ink};-webkit-text-size-adjust:100%">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};padding:24px 10px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${C.rule};border-top:4px solid ${C.brand};border-radius:12px">
<tr><td style="padding:20px 28px 16px;border-bottom:1px solid ${C.rule}">
  <a href="${esc(absoluteUrl("/"))}" style="text-decoration:none;color:${C.ink}"><img src="${esc(absoluteUrl("/email-logo.png?v=8"))}" width="32" height="32" alt="" role="presentation" style="vertical-align:middle;border:0"><span style="vertical-align:middle;margin-left:10px;font-size:20px;font-weight:700;letter-spacing:-0.2px;color:${C.ink}">${esc(siteConfig.name)}</span></a>
</td></tr>
<tr><td style="padding:26px 28px 28px">${bodyHtml}</td></tr>
<tr><td style="padding:18px 28px 22px;background:#fafbfc;border-top:1px solid ${C.rule};border-radius:0 0 12px 12px;font-size:12px;line-height:1.6;color:${C.slate}">${footerHtml}<br><br>${esc(footerHtml.includes(esc(siteConfig.disclaimer)) ? operatorLine() : postal())}</td></tr>
</table></td></tr></table></body></html>`;
}

/** The big heading at the top of an email body. */
const h1 = (text: string) => `<h1 style="font-family:${FONT};font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.3px;margin:0 0 8px;color:${C.ink}">${esc(text)}</h1>`;

/** Who runs the site, with its address (after a footer that already says the site is independent). */
const operatorLine = () => `${siteConfig.name} is run by ${siteConfig.operator.name}, ${siteConfig.operator.address}.`;

/** Every email ends with who runs the site and that it is independent (the first email an ad visitor gets included). */
const postal = () => `${siteConfig.name} is run by ${siteConfig.operator.name}, ${siteConfig.operator.address}. ${siteConfig.name} is independent and not affiliated with the UN, the EU or any employer listed.`;

function button(href: string, label: string): string {
  return `<a href="${esc(href)}" style="display:inline-block;background:${siteConfig.colors.brand};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">${esc(label)}</a>`;
}

export function confirmationEmail(opts: { confirmUrl: string; waitlist: boolean; alerts: boolean }) {
  const what = opts.alerts && opts.waitlist
    ? "the free weekly email with new vacancies, and early access to paid daily alerts"
    : opts.waitlist
      ? "early access to paid daily alerts (one email when they open; nothing is charged)"
      : "the free weekly email with new vacancies (the past week's matches once you confirm, then on Mondays, only when there is something new for your search)";
  const subject = `Confirm your email for ${siteConfig.name}`;
  const html = layout(
    subject,
    `<p style="font-size:16px;line-height:1.6;margin:0 0 16px">Please confirm your email to get ${esc(what)}.</p>
     <p style="margin:0 0 20px">${button(opts.confirmUrl, "Confirm my email")}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0">If you didn't sign up, ignore this email and you won't hear from us again.</p>`,
    `You received this because this address was entered on ${esc(siteConfig.name)}.`,
    "One click and you\u2019re set.",
  );
  const text = `Please confirm your email to get ${what}.\n\nConfirm: ${opts.confirmUrl}\n\nIf you didn't sign up, ignore this email.\n\n${postal()}`;
  return { subject, html, text };
}

// ── Job lists in alert emails ────────────────────────────────

export type AlertGroup = {
  label: string; url: string; jobs: JobListItem[]; total: number;
  /** The saved search behind this section, if any; with stopUrl, the email offers to stop just this search. */
  searchId?: number | null; stopUrl?: string;
};

/** "Stop emails for this search": a link to the unsubscribe page with that search picked, on emails with several searches. */
export function withStopLinks(groups: AlertGroup[], unsubscribeToken: string): AlertGroup[] {
  const searches = groups.filter((g) => g.searchId);
  if (searches.length < 2) return groups;
  return groups.map((g) => (g.searchId ? { ...g, stopUrl: absoluteUrl(`/alerts/unsubscribe?token=${unsubscribeToken}&search=${g.searchId}`) } : g));
}

const stopHtml = (g: AlertGroup) =>
  g.stopUrl ? `<p style="margin:10px 0 0;font-size:13px"><a href="${esc(g.stopUrl)}" style="color:#566476">Stop emails for this search</a></p>` : "";
const stopText = (g: AlertGroup) => (g.stopUrl ? `
Stop emails for this search: ${g.stopUrl}` : "");

/**
 * At most this many vacancies are listed in one email, across all its searches: Gmail clips
 * messages over 102 KB of HTML and hides what comes after, including the unsubscribe link.
 */
export const MAX_JOBS_PER_EMAIL = 50;

/**
 * Keeps at most `max` listed vacancies across the groups. The rows are shared evenly: every search
 * gets the same number, and what a short one doesn't use goes to the others, so with many searches
 * each still shows its first matches. A vacancy that matches several searches is listed once,
 * under the first search that has room for it (never dropped because an earlier search merely
 * fetched it), and never when its id is in `skipIds` (rows the email lists elsewhere). Each group
 * keeps its total, so its "See all N" link still shows.
 */
export function capGroups(groups: AlertGroup[], max = MAX_JOBS_PER_EMAIL, skipIds: Iterable<number> = []): AlertGroup[] {
  const printed = new Set<number>(skipIds);
  const kept: JobListItem[][] = groups.map(() => []);
  const next = groups.map(() => 0);
  /** The group's next vacancy that isn't listed yet (moves its pointer past listed ones). */
  const peek = (i: number): JobListItem | null => {
    const jobs = groups[i].jobs;
    while (next[i] < jobs.length && printed.has(jobs[next[i]].id)) next[i]++;
    return next[i] < jobs.length ? jobs[next[i]] : null;
  };
  let left = Math.max(0, max);
  while (left > 0) {
    const open = groups.map((_, i) => i).filter((i) => peek(i) !== null);
    if (!open.length) break;
    const share = Math.max(1, Math.floor(left / open.length));
    for (const i of open) {
      for (let n = 0; n < share && left > 0; n++) {
        const job = peek(i);
        if (!job) break;
        printed.add(job.id);
        kept[i].push(job);
        left--;
      }
      if (left <= 0) break;
    }
  }
  return groups.map((g, i) => ({ ...g, jobs: kept[i] }));
}

/**
 * How many different new vacancies an alert has: the ones fetched are counted once each, however
 * many searches they match; matches beyond the fetched rows are only known as a number per search.
 */
export function newVacancyCount(groups: AlertGroup[]): number {
  const ids = new Set(groups.flatMap((g) => g.jobs.map((j) => j.id)));
  return ids.size + groups.reduce((n, g) => n + Math.max(0, g.total - g.jobs.length), 0);
}

/** "UNICEF · Nairobi, Kenya · P-3 · Closes in 5 days (Mon 30 Nov)": what is known, nothing guessed (the plain-text email; the HTML rows say the same in a coloured label). */
function jobMeta(j: JobListItem): string {
  const where = locationLabel(j);
  return [
    j.org_name,
    where === NOT_SPECIFIED ? null : where,
    displayGrade(j),
    // "Nationals only" or "Local post", as the badge in the site's lists says.
    localOnlyShort(j),
    j.deadline ? closingText(j.deadline) : null,
  ].filter(Boolean).join(" · ");
}

/**
 * How long is left and the date, as the site's cards say it: "Closes today (Tue 22 Dec)", "Closes tomorrow (Wed 23 Dec)",
 * "Closes in 29 days (Tue 19 Jan 2027)", and past 60 days (or for a date already past) the date alone, "Closes 30 Mar 2027".
 * The date is always there because an email is often read days after it was sent.
 */
export function closingText(deadline: string): string {
  const n = daysUntil(deadline);
  const weekday = new Date(`${deadline}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  const day = `${weekday} ${formatShortDate(deadline)}`;
  if (n === null || n < 0 || n > 60) return `Closes ${formatDate(deadline)}`;
  // Past its UTC day but still listed (open until the day ends in US Pacific time): its last hours.
  if (n === 0 && isLastHours(deadline)) return `Closing now (${day} was the last day)`;
  if (n === 0) return `Closes today (${day})`;
  if (n === 1) return `Closes tomorrow (${day})`;
  return `Closes in ${n} days (${day})`;
}

/** The closing date as a coloured label: red for today or tomorrow, amber within a week, grey after. */
function closingPill(deadline: string | null, untilFilled?: boolean | null): string {
  if (!deadline) return `<span style="font-size:13px;color:${C.slate}">${untilFilled ? "Open until filled" : "No closing date given"}</span>`;
  const n = daysUntil(deadline);
  const [bg, fg] = n !== null && n <= 1 ? ["#fde8e6", "#a3261b"] : n !== null && n <= 7 ? ["#fff1cc", "#7a4b00"] : ["#eef1f5", "#3d4a5c"];
  return `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${bg};color:${fg};font-size:13px;font-weight:600">${esc(closingText(deadline))}</span>`;
}

/**
 * One row per vacancy, laid out like a card on the site: the employer, the title (the link), where
 * and what (place, grade, nationals only), and the closing date as a coloured label. Kept compact
 * so a full email stays well under Gmail's clipping size.
 */
/**
 * A vacancy's link in an email: through /api/go, which counts the click and goes on to the
 * employer's own vacancy (or the vacancy's page here when the employer link is only a careers home page).
 */
const emailJobUrl = (j: Pick<JobListItem, "id">, from: "alert" | "digest" | "closing") => absoluteUrl(`/api/go/${j.id}?from=${from}`);

/** A CV match's score and reasons, when the row comes from cvMatchedJobs (the "Best fits for your CV" section). */
type Matched = { match_score?: number; match_reasons?: Reason[] };
/** Each reason's mark in emails: met, partly met, missing, to check (AI matching), or met / not met. */
const MARK: Record<string, { glyph: string; color: string; word: string }> = {
  met: { glyph: "&#10003;", color: "#0a7a55", word: "Meets" },
  // A plain symbol: the half-filled circle was clipped in phone mail apps.
  partial: { glyph: "&#8776;", color: "#a15c00", word: "Partly" },
  missing: { glyph: "&#10007;", color: "#9b1c1c", word: "Missing" },
  check: { glyph: "?", color: "#566476", word: "Check" },
};
const markOf = (r: Reason) => MARK[r.level ?? (r.ok ? "met" : "missing")];
const MATCH_REASONS_SHOWN = 3;

function matchHtml(j: JobListItem): string {
  const m = j as JobListItem & Matched;
  if (typeof m.match_score !== "number") return "";
  const label = fitLabel(m.match_score);
  const reasons = (m.match_reasons ?? []).slice(0, MATCH_REASONS_SHOWN)
    .map((r) => `<div style="font-size:13px;line-height:1.45;color:${C.ink};margin:2px 0 0"><span style="color:${markOf(r).color};font-weight:700">${markOf(r).glyph}</span>&nbsp; ${esc(r.text)}</div>`)
    .join("");
  const n = matchSteps(m.match_score);
  const steps = `<span style="color:#0a7a55;letter-spacing:1px">${"&#9679;".repeat(n)}</span><span style="color:#c9d7e6;letter-spacing:1px">${"&#9679;".repeat(5 - n)}</span>`;
  return `<div style="margin:8px 0 0;padding:8px 12px;border-radius:8px;background:#eef6ff"><div style="font-size:13px;font-weight:700;color:${C.ink}">${esc(label)} &nbsp;${steps}</div>${reasons}</div>`;
}

function matchText(j: JobListItem): string {
  const m = j as JobListItem & Matched;
  if (typeof m.match_score !== "number") return "";
  const reasons = (m.match_reasons ?? []).slice(0, MATCH_REASONS_SHOWN).map((r) => `\n  ${r.level ? markOf(r).word : r.ok ? "Fits" : "Check"}: ${r.text}`).join("");
  return `\n${fitLabel(m.match_score)}${reasons}`;
}

function jobRowsHtml(jobs: JobListItem[], from: "alert" | "digest" | "closing", tags?: Map<number, string>): string {
  if (!jobs.length) return "";
  const rows = jobs
    .map((j) => {
      const where = locationLabel(j);
      const facts = [where === NOT_SPECIFIED ? null : where, displayGrade(j), localOnlyShort(j)].filter(Boolean).join(" · ");
      return `<tr><td style="padding:14px 0;border-bottom:1px solid ${C.rule}">
<div style="font-size:13px;font-weight:600;color:${C.slate};margin:0 0 2px">${esc(j.org_name ?? "")}</div>
<a href="${esc(emailJobUrl(j, from))}" style="font-size:16px;line-height:1.35;font-weight:700;color:${C.brand};text-decoration:none">${esc(j.title)}</a>
${facts ? `<div style="font-size:14px;color:${C.ink};margin:4px 0 0">${esc(facts)}</div>` : ""}
${tags?.get(j.id) ? `<div style="font-size:13px;color:${C.slate};margin:4px 0 0">For ${esc(tags.get(j.id)!)}</div>` : ""}
${matchHtml(j)}
<div style="margin:8px 0 0">${closingPill(j.deadline, j.until_filled)}</div>
</td></tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${C.rule}">${rows}</table>`;
}

/** A section heading with a small count beside it ("Closing soon  4"). */
function sectionHead(title: string, count: string | null, note?: string): string {
  return `<h2 style="font-size:18px;line-height:1.3;font-weight:700;margin:30px 0 ${note ? "2px" : "10px"};color:${C.ink}">${esc(title)}${count ? ` <span style="display:inline-block;vertical-align:2px;margin-left:4px;padding:1px 9px;border-radius:999px;background:#e7f0fc;color:${C.accent};font-size:13px;font-weight:700">${esc(count)}</span>` : ""}</h2>${note ? `<p style="font-size:14px;line-height:1.5;color:${C.slate};margin:0 0 10px">${esc(note)}</p>` : ""}`;
}

/** A plain call to action under a list ("See all 23 matches"). */
const moreLink = (href: string, label: string) =>
  `<p style="margin:14px 0 0"><a href="${esc(href)}" style="display:inline-block;padding:9px 16px;border:1px solid ${C.rule};border-radius:8px;color:${C.accent};font-size:14px;font-weight:600;text-decoration:none">${esc(label)}</a></p>`;

const jobRowsText = (jobs: JobListItem[], from: "alert" | "digest" | "closing", tags?: Map<number, string>) =>
  jobs.map((j) => `${j.title}\n${jobMeta(j)}${tags?.get(j.id) ? `\nFor ${tags.get(j.id)}` : ""}${matchText(j)}\n${emailJobUrl(j, from)}`).join("\n\n");

/**
 * The free weekly email: the new matches for the subscriber's one search (the
 * caller lists at most 10), with "See all" when there are more. One calm line
 * offers daily alerts (the free trial once billing is live, early access before;
 * no trial to an address that has had a plan: hadTrial).
 * `first`: the email sent right after a free sign-up is confirmed (sendFirstMatches in
 * src/lib/digest.ts): the same list, for the past week, worded as the first matches.
 * `closedBefore`: matches of the past week that closed before this email (closedMatchIds in
 * src/lib/jobs.ts); said in the line that offers daily alerts, never in the first email.
 */
export function weeklyEmail(opts: { groups: AlertGroup[]; search: string; trialUrl: string; accountUrl: string; unsubscribeUrl: string; hadTrial?: boolean; first?: boolean; closedBefore?: number; offerCvCheck?: boolean }) {
  // One search: one list, as always. Several saved searches: a section for each (the daily alerts' layout).
  const multi = opts.groups.length > 1;
  const all = !multi && opts.search === "";
  const groups = capGroups(opts.groups);
  const total = newVacancyCount(opts.groups);
  const subject = opts.first
    ? all
      ? `Your first email: ${total} international ${total === 1 ? "vacancy" : "vacancies"} from the past week`
      : `Your first matches: ${total} ${total === 1 ? "vacancy" : "vacancies"} for your ${multi ? "searches" : "search"}`
    : all
      ? `${total} new international ${total === 1 ? "vacancy" : "vacancies"} this week`
      : `${total} new ${total === 1 ? "vacancy matches" : "vacancies match"} your ${multi ? "searches" : "search"} this week`;
  const listed = new Set(groups.flatMap((g) => g.jobs.map((j) => j.id)));
  const sections = groups.map((g, i) => {
    const more = opts.groups[i].total > g.jobs.filter((j) => listed.has(j.id)).length
      ? moreLink(g.url, multi ? `See all ${g.total} on ${siteConfig.name}` : `See all ${g.total} new vacancies on ${siteConfig.name}`)
      : "";
    const rows = g.jobs.length ? jobRowsHtml(g.jobs, "digest") : `<p style="font-size:14px;color:${C.slate};margin:0">Its new matches are already listed in this email.</p>`;
    return `${multi ? sectionHead(g.label, `${g.total} new`) : ""}${rows}${more}${stopHtml(g)}`;
  }).join("");
  const p = siteConfig.premium;
  const closed = opts.first ? 0 : Math.max(0, Math.floor(opts.closedBefore ?? 0));
  const why = closed
    ? `${closed} more ${closed === 1 ? "vacancy" : "vacancies"} matched your ${multi ? "searches" : "search"} this past week but closed before this email.`
    : "Some vacancies close within days of being posted, before the next weekly email.";
  const upsell = BILLING_LIVE
    ? { lead: `${why} Premium sends new matches every day, reminds you before vacancies you saved close and uses AI to check each vacancy's requirements against your CV.`, link: opts.hadTrial ? "Get Premium" : `Start a ${p.trialDays}-day free trial` }
    : { lead: "Daily alerts and AI matching to your CV are coming.", link: "Join early access" };
  const intro = opts.first
    ? all ? "Vacancies listed in the past week that are still open." : multi ? "Listed in the past week and still open, for your saved searches." : `Listed in the past week and still open, for your search: ${opts.groups[0].label}.`
    : all ? "The newest vacancies of the past week." : multi ? "New this week for your saved searches." : `New this week for your search: ${opts.groups[0].label}.`;
  const heading = opts.first ? (all ? "This past week's vacancies" : "Your first matches") : "This week's new vacancies";
  // In the first email, once the plan can be bought: the free CV check (src/lib/matching/free-check.ts), on the account page.
  const cvCheck = opts.first && BILLING_LIVE && opts.offerCvCheck !== false
    ? { lead: "How well does your CV fit? Check it once, free: AI compares it with open vacancies, those for your search first, and shows the three that fit best, with what you meet and what's missing.", link: "Open your account", url: absoluteUrl("/account") }
    : null;
  // After the first email, when the next ones come.
  const next = opts.first ? " After this, your email comes on Mondays, and only when there are new matches." : "";
  const html = layout(
    subject,
    `<h1 style="font-family:${FONT};font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.3px;margin:0 0 8px">${heading}</h1>
     <p style="font-size:15px;color:#566476;margin:0 0 10px">${esc(intro)} Apply on each employer's own website.${esc(next)}</p>
     ${sections}
     ${cvCheck ? `<p style="font-size:14px;line-height:1.6;color:${C.ink};margin:24px 0 0;padding:12px 14px;background:${C.page};border-radius:8px">${esc(cvCheck.lead)} <a href="${esc(cvCheck.url)}" style="color:${siteConfig.colors.accent};font-weight:600">${esc(cvCheck.link)}</a></p>` : ""}
     ${cvCheck ? "" : `<p style="font-size:14px;line-height:1.6;color:#566476;margin:24px 0 0">${esc(upsell.lead)} <a href="${esc(opts.trialUrl)}" style="color:${siteConfig.colors.accent};font-weight:600">${esc(upsell.link)}</a></p>`}
     ${opts.first ? `<p style="font-size:14px;line-height:1.6;color:#566476;margin:16px 0 0">${esc(inboxTip())}</p>` : ""}`,
    `${footerLink(opts.accountUrl, "Manage your alerts", multi ? "your searches" : "your search")}${footerLink(opts.unsubscribeUrl, "Unsubscribe")}${shareLine()}<br><br>You get this free ${opts.first ? "" : "weekly "}email because you signed up on ${esc(siteConfig.name)}.<br><br>${esc(siteConfig.disclaimer)}`,
    weeklyPreheader(groups),
  );
  const textSections = groups.map((g) => `${multi ? `${g.label} (${g.total} new)\n\n` : ""}${jobRowsText(g.jobs, "digest")}${g.total > g.jobs.length ? `\n\nSee all ${g.total}: ${g.url}` : ""}${stopText(g)}`).join("\n\n");
  const text =
    `${heading} on ${siteConfig.name}\n${intro}${next}\n\n` +
    textSections +
    (cvCheck ? `\n\n${cvCheck.lead} ${cvCheck.link}: ${cvCheck.url}` : `\n\n${upsell.lead} ${upsell.link}: ${opts.trialUrl}`) +
    (opts.first ? `\n\n${inboxTip()}` : "") +
    `\n\n${SHARE_TEXT} ${absoluteUrl("/share")}` +
    `\n\nManage your alerts: ${opts.accountUrl}\nUnsubscribe: ${opts.unsubscribeUrl}\n\n${postal()}`;
  return { subject, html, text };
}

/** The address the emails come from ("alerts@…"), as EMAIL_FROM or the site config gives it. */
function senderEmail(): string {
  const from = process.env.EMAIL_FROM || siteConfig.emailFrom;
  return (from.match(/<([^>]+)>/)?.[1] ?? from).trim();
}

/** In the first emails (the first weekly email, the Premium welcome): adding the sender to contacts keeps the next ones out of spam. */
function inboxTip(): string {
  return `So the next emails reach your inbox, add ${senderEmail()} to your contacts.`;
}

/** The weekly email's inbox preview: its first two vacancies ("Finance Officer, UNICEF; Data Analyst, WFP"). */
function weeklyPreheader(groups: AlertGroup[]): string {
  // "Programme Specialist at UNDP": the short name where there is one, so two fit in the preview.
  const first = groups.flatMap((g) => g.jobs).slice(0, 2).map((j) => [j.title, j.org_short || j.org_name].filter(Boolean).join(" at "));
  return first.length ? `${first.join("; ")}${groups.flatMap((g) => g.jobs).length > 2 ? " and more" : ""}` : "";
}

/** In alert emails: an invitation to say how the alerts helped (/share; quoted on the site only with permission). */
const SHARE_TEXT = "Did an alert help you apply? Tell us:";
function shareLine(): string {
  return `Did an alert help you apply? <a href="${esc(absoluteUrl("/share"))}" style="color:#566476">Tell us</a>.`;
}

// ── Paid email alerts ────────────────────────────────────────

/**
 * Footer of the emails to subscribers (the postal line is added by layout()). "alerts" (alert, weekly and
 * reminder emails, often forwarded): a link that only manages searches, frequency and emails
 * (/alerts/manage, the unsubscribe token), never one that signs in. "account" (welcome, sign-in link):
 * the account link itself, with a word not to forward it.
 */
function accountFooter(url: string, unsubscribeUrl: string, kind: "account" | "alerts" | "free" = "account"): string {
  const link = kind !== "account"
    ? footerLink(url, "Manage your alerts", kind === "free" ? "your search" : "searches, daily or weekly")
    : footerLink(url, "Your account", "saved searches, daily or weekly, plan");
  // Straight after "Your account", so it can't be read as being about Unsubscribe.
  const keep = kind !== "account" ? "" : `<div style="margin:0 0 10px;font-size:13px">\u201cYour account\u201d signs you in: please don't forward this email.</div>`;
  return `${link}${keep}${footerLink(unsubscribeUrl, "Unsubscribe")}${shareLine()}<br><br>${esc(siteConfig.disclaimer)}`;
}

/** A footer link on a line of its own, tall enough to tap on a phone and clear of the next one. */
function footerLink(href: string, label: string, note?: string): string {
  return `<div style="margin:0 0 2px"><a href="${esc(href)}" style="display:inline-block;padding:11px 0;font-size:15px;line-height:1.5;color:${C.ink};font-weight:600">${esc(label)}</a>${note ? ` <span style="font-size:13px">(${esc(note)})</span>` : ""}</div>`;
}

const accountFooterText = (url: string, unsubscribeUrl: string, kind: "account" | "alerts" | "free" = "account") =>
  `${SHARE_TEXT} ${absoluteUrl("/share")}\n\n${kind !== "account" ? `Manage your alerts (${kind === "free" ? "your search" : "searches, frequency"}): ${url}` : `Your account (saved searches, frequency, billing): ${url}\nThe account link signs you in: please don't forward this email.`}\nUnsubscribe: ${unsubscribeUrl}\n\n${postal()}`;

/**
 * What the subscriber will be charged: their plan's price when `plan` is one of the plan
 * descriptions (planDescription), otherwise both plans, neutrally.
 */
function chargeLine(plan: string): string {
  const [m, q] = siteConfig.premium.plans;
  if (plan === planDescription("quarter")) return `${q.price} every ${q.per}`;
  if (plan === planDescription("month")) return `${m.price} every ${m.per}`;
  return `the price of the plan you chose (${m.price} every ${m.per} or ${q.price} every ${q.per})`;
}

/** Under the button of an email about the plan: what its link does and for how long (planEmailSignInUrl, src/lib/account.ts). */
export const PLAN_LINK_DAYS = 7;
/** Plain text: the sign-in page's address is written out. */
const planLinkNote = (what: "button" | "link") =>
  `The ${what} signs you in and works for ${PLAN_LINK_DAYS} days. After that, ask for a new sign-in link at ${absoluteUrl("/account/login")}. Please don't forward this email.`;
/** HTML: the same, with the sign-in page as a link (a long address can't wrap on a phone and made the email wider than the screen). */
const planLinkNoteHtml = (what: "button" | "link") =>
  `The ${what} signs you in and works for ${PLAN_LINK_DAYS} days. After that, ask for a new sign-in link on the <a href="${esc(absoluteUrl("/account/login"))}" style="color:#566476">Sign in page</a>. Please don't forward this email.`;

/**
 * Sent once when a subscriber's trial (or subscription) starts. `plan` is planDescription() of their plan.
 * trialEndsAt only while the subscription is in its trial (welcomeTrialEnd): a plan that started
 * without one gets no trial wording.
 */
export function welcomeEmail(opts: { accountUrl: string; unsubscribeUrl: string; trialEndsAt: string | null; plan: string }) {
  const subject = `Your ${siteConfig.name} ${siteConfig.premium.name} is on`;
  const refundsUrl = absoluteUrl("/refunds");
  const charge = chargeLine(opts.plan);
  const trial = opts.trialEndsAt
    ? `Your free trial runs until ${formatDate(opts.trialEndsAt)}. After your trial you're charged ${charge} ${EMAIL_TAX_NOTE}, renewing automatically until you cancel. Cancel any time from your account page.`
    : `You're charged ${charge} ${EMAIL_TAX_NOTE}, renewing automatically until you cancel. Cancel any time from your account page.`;
  const billing = `${trial} ${CARD_STATEMENT_LINE}`;
  const steps: [string, string][] = [
    ["Search the jobs and choose \u201cEmail me new jobs for this search\u201d", "for every kind of vacancy you want. You can save as many searches as you like."],
    ["Add your CV on your account page", "and new vacancies in the places you search are checked against it, requirement by requirement."],
    ["Save vacancies you like", "and we remind you 3 days before each one closes."],
  ];
  const lead = "We'll email you once a day with new vacancies that match your saved searches, each with its closing date. The first comes with the next daily send, if there is something new for you. You can switch to one email a week on your account page.";
  const html = layout(
    subject,
    `<h1 style="font-family:${FONT};font-size:24px;line-height:1.3;margin:0 0 12px">Welcome to ${esc(siteConfig.premium.name)}</h1>
     <p style="font-size:16px;line-height:1.6;margin:0 0 16px">${esc(lead)}</p>
     <p style="font-size:16px;line-height:1.6;font-weight:700;margin:0 0 6px">To get the most from it</p>
     <ol style="font-size:16px;line-height:1.6;margin:0 0 20px;padding-left:22px">${steps.map(([a, b]) => `<li style="margin:0 0 6px"><strong>${esc(a)}</strong> ${esc(b)}</li>`).join("")}</ol>
     <p style="margin:0 0 20px">${button(opts.accountUrl, "Open my account")}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0 0 12px">${esc(inboxTip())}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0 0 12px">${planLinkNoteHtml("button")}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0">${esc(billing)} <a href="${esc(refundsUrl)}" style="color:#566476">Refund policy</a>.</p>`,
    accountFooter(opts.accountUrl, opts.unsubscribeUrl),
    "Three steps to get the most from your daily alerts.",
  );
  const text = `Welcome to ${siteConfig.premium.name} on ${siteConfig.name}.\n\n${lead}\n\nTo get the most from it:\n${steps.map(([a, b], i) => `${i + 1}. ${a} ${b}`).join("\n")}\n\nOpen my account: ${opts.accountUrl}\n${inboxTip()}\n${planLinkNote("link")}\n\n${billing} Refund policy: ${refundsUrl}\n\n${accountFooterText(opts.accountUrl, opts.unsubscribeUrl)}`;
  return { subject, html, text };
}

/**
 * "Email me my account link" (sent only to the address itself). purpose
 * "cancel": the same link, worded for cancelling a plan; "already": someone
 * started a checkout with this address, which already has daily alerts.
 */
export function accountLinkEmail(opts: { accountUrl: string; unsubscribeUrl: string; purpose?: "manage" | "cancel" | "already" | "gift" }) {
  const purpose = opts.purpose ?? "manage";
  const plan = siteConfig.premium.name;
  const copy = purpose === "gift"
    ? {
        // A free plan given by the site owner (Admin → Subscribers): never charged.
        subject: `You've been given free ${plan} on ${siteConfig.name}`,
        lead: `You've been given ${siteConfig.name} ${plan} for free: new vacancies that match your searches every day, a reminder before vacancies you saved close, and AI matching to your CV. Nothing is charged, now or later, and no card is needed. Open your account to add the searches you want.`,
        button: "Set up my searches",
      }
    : purpose === "cancel"
    ? {
        subject: `Your link to cancel your ${siteConfig.name} plan`,
        lead: `Here is the link to your ${siteConfig.name} account. To cancel your plan, open it and choose “Cancel plan”: it opens Stripe’s page to cancel. You keep alerts until the end of the period you've paid for and aren't charged again.`,
        button: "Open my account to cancel",
      }
    : purpose === "already"
      ? {
          subject: `You already have ${siteConfig.name} ${plan}`,
          lead: `Someone, probably you, started a checkout for ${plan} with this address. You already have ${plan}, so there's nothing to buy. Here is the link to your account, where you can add searches, choose daily or weekly emails and manage billing.`,
          button: "Open my account",
        }
      : {
          subject: `Your ${siteConfig.name} sign-in link`,
          lead: `Here is your link to sign in to your ${siteConfig.name} account, with your saved jobs, searches, CV matches and plan.`,
          button: "Sign in",
        };
  // A sign-in link (sendAccountLink): it works for 24 hours, on as many devices as needed; each stays signed in.
  const later = "After that, ask for a new one on the Sign in page.";
  const note = purpose === "gift"
    ? { html: planLinkNoteHtml("button"), text: planLinkNote("link") }
    : purpose === "already"
    ? { html: esc(`The button signs you in and works for 24 hours. ${later} If you didn't start a checkout, you can ignore this email: nothing changes.`), text: `The link signs you in and works for 24 hours. ${later} If you didn't start a checkout, ignore this email: nothing changes.` }
    : { html: esc(`The button signs you in and works for 24 hours, on each device you use: they all stay signed in to the same account. ${later} If you didn't ask for this, you can ignore this email.`), text: `The link signs you in and works for 24 hours, on each device you use: they all stay signed in to the same account. ${later} If you didn't ask for this, ignore this email.` };
  const html = layout(
    copy.subject,
    `<p style="font-size:16px;line-height:1.6;margin:0 0 16px">${esc(copy.lead)}</p>
     <p style="margin:0 0 20px">${button(opts.accountUrl, copy.button)}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0">${note.html}</p>`,
    accountFooter(opts.accountUrl, opts.unsubscribeUrl),
    purpose === "gift" ? "Nothing is charged, now or later." : purpose === "cancel" ? "Open it and choose \u201cCancel plan\u201d." : purpose === "already" ? "Nothing to buy: here is your sign-in link." : "It works for 24 hours, on each device you use.",
  );
  const text = `${copy.lead}\n\n${copy.button}: ${opts.accountUrl}\n\n${note.text}\n\n${accountFooterText(opts.accountUrl, opts.unsubscribeUrl)}`;
  return { subject: copy.subject, html, text };
}

/**
 * The single-use link to continue a checkout, sent when the address on the
 * form has had a plan before (the page shows the terms for this address:
 * no second free trial). Sent only to the address itself.
 */
export function checkoutLinkEmail(opts: { continueUrl: string; hours: number }) {
  const plan = siteConfig.premium.name;
  const subject = `Continue to ${siteConfig.name} ${plan}`;
  const lead = `Someone, probably you, asked to start ${plan} with this address. Open the link to see the plan's terms for this address and continue to payment.`;
  const note = `The link works once and expires in ${opts.hours} hours. If you didn't ask for this, ignore this email: nothing happens and nothing is charged.`;
  const html = layout(
    subject,
    `<p style="font-size:16px;line-height:1.6;margin:0 0 16px">${esc(lead)}</p>
     <p style="margin:0 0 20px">${button(opts.continueUrl, "Continue")}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0">${esc(note)}</p>`,
    `You received this because this address was entered at checkout on ${esc(siteConfig.name)}.`,
  );
  const text = `${lead}\n\nContinue: ${opts.continueUrl}\n\n${note}\n\n${postal()}`;
  return { subject, html, text };
}

/**
 * A second plan for one address (two checkouts finished at about the same time) was canceled in
 * Stripe at once and never applied: tell the customer, and how to get a charge back. Replies go to
 * the contact address (see replyTo in src/lib/email.ts); the owner refunds it in Stripe.
 */
export function duplicatePlanEmail() {
  const plan = siteConfig.premium.name;
  const subject = "We canceled a duplicate plan";
  const lead = `We canceled a duplicate plan for this address: two checkouts for ${plan} were completed at about the same time. Your first plan keeps running as before, and the duplicate won't be charged again.`;
  const note = "If you were charged for the duplicate, reply to this email and we'll refund the charge.";
  const html = layout(
    subject,
    `<p style="font-size:16px;line-height:1.6;margin:0 0 16px">${esc(lead)}</p>
     <p style="font-size:16px;line-height:1.6;margin:0">${esc(note)}</p>`,
    `You received this because a checkout on ${esc(siteConfig.name)} was completed with this address.`,
  );
  const text = `${lead}\n\n${note}\n\n${postal()}`;
  return { subject, html, text };
}

/** Premium's deadline reminder: a saved vacancy (not marked applied) closing within this many days, once (src/lib/digest.ts). */
export const SAVED_REMINDER_DAYS = 3;

/** "Closes in 2 days" / "Closes tomorrow" / "Closes today", for a reminder's subject. */
function closesIn(deadline: string | null): string {
  const n = deadline ? daysUntil(deadline) : null;
  return n === 0 && deadline && isLastHours(deadline) ? "is closing now" : n === 0 ? "closes today" : n === 1 ? "closes tomorrow" : n !== null ? `closes in ${n} days` : "closes soon";
}

/** Under the reminder's heading, for one vacancy or several. */
const reminderNote = (n: number) =>
  n === 1
    ? "You saved this vacancy and haven't marked it as applied. Already applied? Mark it on your Saved jobs page."
    : "You saved these vacancies and haven't marked them as applied. Already applied? Mark them on your Saved jobs page.";

/** At most this many saved vacancies are listed in one reminder (the rest are a line pointing to Saved jobs), so a long list can't push the email past Gmail's clipping size. */
export const REMINDERS_LISTED = 10;
const moreReminders = (n: number) => (n > REMINDERS_LISTED ? `And ${n - REMINDERS_LISTED} more: see your Saved jobs page.` : "");

/** The reminder section: at the top of a Premium alert, or the whole of a reminder email. */
function reminderHtml(jobs: JobListItem[], savedUrl: string): string {
  if (!jobs.length) return "";
  const more = moreReminders(jobs.length);
  return `${sectionHead(jobs.length === 1 ? "A vacancy you saved closes soon" : "Vacancies you saved close soon", String(jobs.length), reminderNote(jobs.length))}${jobRowsHtml(jobs.slice(0, REMINDERS_LISTED), "closing")}
<p style="margin:12px 0 0;font-size:14px">${more ? `${esc(more)} ` : ""}<a href="${esc(savedUrl)}" style="color:${C.accent};font-weight:600">Open your saved jobs</a></p>`;
}
const reminderText = (jobs: JobListItem[], savedUrl: string) =>
  jobs.length ? `${jobs.length === 1 ? "A vacancy you saved closes soon" : "Vacancies you saved close soon"}\n${reminderNote(jobs.length)}\n\n${jobRowsText(jobs.slice(0, REMINDERS_LISTED), "closing")}${moreReminders(jobs.length) ? `\n\n${moreReminders(jobs.length)}` : ""}\n\nYour saved jobs: ${savedUrl}` : "";

/**
 * Premium's deadline reminder on a day without an alert: the saved vacancies (not marked applied)
 * that close within SAVED_REMINDER_DAYS, each reminded of once.
 */
export function savedReminderEmail(opts: { jobs: JobListItem[]; accountUrl: string; unsubscribeUrl: string }) {
  const savedUrl = absoluteUrl("/saved");
  const one = opts.jobs.length === 1 ? opts.jobs[0] : null;
  const subject = one ? `${one.title} ${closesIn(one.deadline)}` : `${opts.jobs.length} vacancies you saved close soon`;
  const html = layout(
    subject,
    `${h1(one ? "A vacancy you saved closes soon" : "Vacancies you saved close soon")}
     <p style="font-size:15px;line-height:1.55;color:${C.slate};margin:0">${esc(reminderNote(opts.jobs.length))}</p>
     ${jobRowsHtml(opts.jobs.slice(0, REMINDERS_LISTED), "closing")}
     ${moreReminders(opts.jobs.length) ? `<p style="font-size:14px;color:${C.slate};margin:12px 0 0">${esc(moreReminders(opts.jobs.length))}</p>` : ""}
     <p style="margin:20px 0 0">${button(savedUrl, "Open your saved jobs")}</p>`,
    accountFooter(opts.accountUrl, opts.unsubscribeUrl, "alerts"),
    reminderNote(opts.jobs.length),
  );
  const text = `${subject}\n\n${reminderNote(opts.jobs.length)}\n\n${jobRowsText(opts.jobs.slice(0, REMINDERS_LISTED), "closing")}${moreReminders(opts.jobs.length) ? `\n\n${moreReminders(opts.jobs.length)}` : ""}\n\nYour saved jobs: ${savedUrl}\n\n${accountFooterText(opts.accountUrl, opts.unsubscribeUrl, "alerts")}`;
  return { subject, html, text };
}

/**
 * "Your CV check is ready" (the free CV check, src/lib/matching/free-check.ts): the vacancies that fit
 * best, each with its verdict, and where to read what is met and what is missing. `checked`: how many
 * vacancies the CV was compared with. One calm line about the plan, which does this every day.
 */
export function freeCvCheckEmail(opts: { jobs: JobListItem[]; checked: number; hasSearch: boolean; matchesUrl: string; pricingUrl: string; accountUrl: string; unsubscribeUrl: string }) {
  const n = opts.jobs.length;
  const scores = opts.jobs.map((j) => (j as Matched).match_score ?? 0);
  const subject = "Your free CV check is ready";
  const lead = `We compared your CV with ${freeCheckScope(opts.checked, opts.hasSearch)}. ${freeCheckVerdict(scores)}${n ? "" : " A wider search on the site may find more."}`;
  const plan = `${siteConfig.premium.name} compares your CV with new vacancies in the places you search, every day, and emails you the ones that fit.`;
  const keep = `We delete your CV 30 days after you added it, unless you start ${siteConfig.premium.name}. You can delete it sooner on your account page.`;
  const html = layout(
    subject,
    `${h1("Your free CV check is ready")}
     <p style="font-size:15px;line-height:1.55;color:${C.slate};margin:0">${esc(lead)}</p>
     ${n ? jobRowsHtml(opts.jobs, "alert") : ""}
     <p style="margin:20px 0 0">${button(opts.matchesUrl, n ? "Open your CV check" : "Open your account")}</p>
     <p style="font-size:14px;line-height:1.6;color:${C.slate};margin:24px 0 0">${esc(plan)} <a href="${esc(opts.pricingUrl)}" style="color:${C.accent};font-weight:600">See ${esc(siteConfig.premium.name)}</a></p>
     <p style="font-size:13px;line-height:1.6;color:${C.slate};margin:12px 0 0">${esc(keep)}</p>`,
    accountFooter(opts.accountUrl, opts.unsubscribeUrl, "free"),
    freeCheckPreview(scores),
  );
  const text = `${subject}\n\n${lead}${n ? `\n\n${jobRowsText(opts.jobs, "alert")}` : ""}\n\nYour CV check: ${opts.matchesUrl}\n\n${plan} ${opts.pricingUrl}\n\n${keep}\n\n${accountFooterText(opts.accountUrl, opts.unsubscribeUrl, "free")}`;
  return { subject, html, text };
}

/** At most this many CV matches are listed in a Premium alert (they count towards MAX_JOBS_PER_EMAIL). */
export const CV_MATCHES_LISTED = 10;

/**
 * What a paid alert lists, in two parts and never one vacancy twice: `search`, the new vacancies
 * of the saved searches, merged into one list (each listed once, under the first search that has
 * room for it, see capGroups; `tags` names the searches a vacancy matches when there are several);
 * and `cv`, the vacancies that fit the CV and aren't already in `search` (a vacancy in both
 * shows its CV match under its row in `search`). At most MAX_JOBS_PER_EMAIL in all. The caller
 * records every listed vacancy (src/lib/digest.ts), so no later email lists it again.
 */
export function alertListing(groups: AlertGroup[], cv: AlertGroup | null = null) {
  const cvJobs = cv?.jobs ?? [];
  const capped = capGroups(groups, MAX_JOBS_PER_EMAIL - Math.min(cvJobs.length, CV_MATCHES_LISTED));
  const matchOf = new Map(cvJobs.map((j) => [j.id, j]));
  const search = capped.flatMap((g) => g.jobs).map((j) => (matchOf.has(j.id) ? { ...j, ...pickMatch(matchOf.get(j.id)!) } : j));
  const inSearch = new Set(search.map((j) => j.id));
  const cvRows = cvJobs.filter((j) => !inSearch.has(j.id)).slice(0, Math.min(CV_MATCHES_LISTED, MAX_JOBS_PER_EMAIL - search.length));
  const tags = new Map<number, string>();
  if (groups.length > 1) {
    for (const j of search) {
      const labels = groups.filter((g) => g.jobs.some((x) => x.id === j.id)).map((g) => g.label);
      if (labels.length) tags.set(j.id, labels.join(", "));
    }
  }
  return { search, cv: cvRows, tags, capped };
}

const pickMatch = (j: JobListItem) => {
  const m = j as JobListItem & Matched;
  return { match_score: m.match_score, match_reasons: m.match_reasons };
};

/**
 * One paid-alert email per subscriber, in two plain sections: "New for your searches" (every saved
 * search's new vacancies in one list, see alertListing) and "Best fits for your CV" (Premium with
 * a matched CV); above them, on the days there are any, the saved vacancies closing soon
 * (`reminders`, Premium's deadline reminder). Each vacancy's closing date is a coloured label on its row: red for today or
 * tomorrow, amber within a week. Either section may be empty, not both. With a matched CV (`cvMatched`)
 * but no new vacancy that fits it, one quiet line says so, so the member knows the matching ran.
 */
export function alertEmail(opts: { groups: AlertGroup[]; cv?: AlertGroup | null; cvMatched?: boolean; reminders?: JobListItem[]; frequency: "daily" | "weekly"; accountUrl: string; unsubscribeUrl: string }) {
  const reminders = opts.reminders ?? [];
  const savedUrl = absoluteUrl("/saved");
  const { search, cv, tags } = alertListing(opts.groups, opts.cv ?? null);
  const searchTotal = Math.max(search.length, newVacancyCount(opts.groups));
  const total = searchTotal + cv.length;
  const many = opts.groups.length > 1;
  const subject = search.length && cv.length
    ? `${total} vacancies for your ${many ? "searches" : "search"} and your CV`
    : search.length
      ? `${searchTotal} new ${searchTotal === 1 ? "vacancy matches" : "vacancies match"} your ${many ? "searches" : "search"}`
      : `${cv.length} ${cv.length === 1 ? "vacancy fits" : "vacancies fit"} your CV`;
  const when = opts.frequency === "daily" ? "since yesterday's email" : "since last week's email";
  // A CV match can be a vacancy posted earlier (a new CV's first matches mostly are): only the searches' part is "since yesterday".
  const lead = search.length ? `New on ${siteConfig.name} ${when}${cv.length ? ", and open vacancies that fit your CV" : ""}. Apply on each employer's own website.` : "Open vacancies that fit your CV. Apply on each employer's own website.";

  // Section 1: the searches. Which searches when there are several, "See all" for any search with
  // more new matches than listed, and "Stop a search" links.
  const listed = new Set(search.map((j) => j.id));
  const more = opts.groups.filter((g) => g.total > g.jobs.filter((j) => listed.has(j.id)).length);
  const searchHead = many ? "New for your searches" : "New for your search";
  const searchNote = many ? `Your searches: ${opts.groups.map((g) => g.label).join("; ")}` : opts.groups[0]?.label ?? "";
  const moreHtml = more.length
    ? `<p style="margin:14px 0 0;font-size:14px;line-height:1.7">${more.map((g) => `<a href="${esc(g.url)}" style="color:${C.accent};font-weight:600">See all ${g.total} new for ${esc(g.label)}</a>`).join("<br>")}</p>`
    : "";
  const stops = opts.groups.filter((g) => g.stopUrl);
  const stopsHtml = stops.length
    ? `<p style="margin:12px 0 0;font-size:13px;color:${C.slate}">Stop a search: ${stops.map((g) => `<a href="${esc(g.stopUrl!)}" style="color:#566476">${esc(g.label)}</a>`).join(" &middot; ")}</p>`
    : "";
  const searchHtml = search.length ? `${sectionHead(searchHead, `${searchTotal} new`, searchNote)}${jobRowsHtml(search, "alert", tags)}${moreHtml}${stopsHtml}` : "";

  // Section 2: the CV.
  const cvHtml = cv.length && opts.cv
    ? `${sectionHead("Best fits for your CV", `${cv.length} new ${cv.length === 1 ? "match" : "matches"}`, "AI checked each one's requirements against your CV.")}${jobRowsHtml(cv, "alert")}${moreLink(opts.cv.url, "See all your CV matches")}`
    : "";
  // No CV section, and no CV match shown under a search row either: say so in one line.
  const noFit = !!opts.cvMatched && !cv.length && !search.some((j) => (j as JobListItem & Matched).match_score != null);
  // "checked so far": reviews are capped per day and only vacancies with enough text are screened, so the line
  // claims only what was checked.
  const noFitLine = "None of the new vacancies checked against your CV so far fits it closely.";
  const noFitHtml = noFit
    ? `<p style="font-size:14px;line-height:1.6;color:${C.slate};margin:24px 0 0">${noFitLine} <a href="${esc(absoluteUrl("/account/matches"))}" style="color:${C.accent};font-weight:600">See all your CV matches</a></p>`
    : "";

  const manage = `<p style="font-size:14px;line-height:1.6;color:${C.slate};margin:28px 0 0">Want different vacancies? <a href="${esc(absoluteUrl("/jobs"))}" style="color:${C.accent};font-weight:600">Search the jobs</a> and choose &ldquo;Email me new jobs for this search&rdquo;, or <a href="${esc(opts.accountUrl)}" style="color:${C.accent};font-weight:600">manage your alerts</a>.</p>`;
  const h = `${total} ${cv.length ? "" : "new "}${total === 1 ? "vacancy" : "vacancies"} for you`;
  const html = layout(
    subject,
    `${h1(h)}
     <p style="font-size:15px;line-height:1.55;color:${C.slate};margin:0">${esc(lead)}</p>
     ${reminderHtml(reminders, savedUrl)}${searchHtml}${cvHtml}${noFitHtml}${manage}`,
    accountFooter(opts.accountUrl, opts.unsubscribeUrl, "alerts"),
    reminders.length ? `${reminders.length === 1 ? "A vacancy you saved closes" : `${reminders.length} vacancies you saved close`} soon. ${lead}` : lead,
  );
  const text =
    `${h} on ${siteConfig.name}\n${lead}\n\n` +
    [
      ...(reminders.length ? [reminderText(reminders, savedUrl)] : []),
      ...(search.length ? [`${searchHead} (${searchTotal} new)${searchNote ? `\n${searchNote}` : ""}\n\n` +
        jobRowsText(search, "alert", tags) +
        more.map((g) => `\n\nSee all ${g.total} new for ${g.label}: ${g.url}`).join("") +
        stops.map((g) => `\nStop ${g.label}: ${g.stopUrl}`).join("")] : []),
      ...(cv.length && opts.cv ? [`Best fits for your CV (${cv.length} new ${cv.length === 1 ? "match" : "matches"})\n\n${jobRowsText(cv, "alert")}\n\nSee all your CV matches: ${opts.cv.url}`] : []),
      ...(noFit ? [`${noFitLine} See all your CV matches: ${absoluteUrl("/account/matches")}`] : []),
    ].join("\n\n---\n\n") +
    `\n\n${accountFooterText(opts.accountUrl, opts.unsubscribeUrl, "alerts")}`;
  return { subject, html, text };
}

// ── Plan notices (transactional) ─────────────────────────────
// Sent because the address has a plan, so they go out even after the address
// unsubscribed from alerts; that's why their footer has no unsubscribe link.

const planFooter = (accountUrl: string) =>
  `You're receiving this because this address has a ${esc(siteConfig.name)} ${esc(siteConfig.premium.name)} plan. It is not a marketing email.
    <br><br>${footerLink(accountUrl, "Your account", "change searches, manage billing or cancel")}`;

const planFooterText = (accountUrl: string) =>
  `You're receiving this because this address has a ${siteConfig.name} ${siteConfig.premium.name} plan. Your account: ${accountUrl}\n\n${postal()}`;

/** About 3 days before a free trial turns into the first payment (sent once). */
export function trialReminderEmail(opts: { plan: string; price: string; chargeDate: string; accountUrl: string }) {
  const date = formatDate(opts.chargeDate);
  const subject = `Your ${siteConfig.name} free trial ends on ${date}`;
  const lines = [
    `Your free trial of ${siteConfig.name} ${siteConfig.premium.name} ends on ${date}.`,
    `On that day your first payment of ${opts.price} ${EMAIL_TAX_NOTE} is taken for your plan: ${opts.plan}. After that the plan renews automatically until you cancel.`,
    `If you don't want to pay, cancel before ${date} on your account page. If you cancel before then, you pay nothing.`,
  ];
  const html = layout(
    subject,
    `<h1 style="font-family:${FONT};font-size:24px;line-height:1.3;margin:0 0 12px">Your free trial ends on ${esc(date)}</h1>
     ${lines.map((l) => `<p style="font-size:16px;line-height:1.6;margin:0 0 12px">${esc(l)}</p>`).join("")}
     <p style="margin:8px 0 20px">${button(opts.accountUrl, "Cancel or manage my plan")}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0">Payments are handled by Stripe: receipts come from Link, Stripe’s merchant of record service. ${esc(CARD_STATEMENT_LINE)} ${planLinkNoteHtml("button")}</p>`,
    planFooter(opts.accountUrl),
    `Your first payment of ${opts.price} is taken that day unless you cancel before.`,
  );
  const text = `${lines.join("\n\n")}\n\nCancel or manage your plan: ${opts.accountUrl}\n${planLinkNote("link")}\n\n${planFooterText(opts.accountUrl)}`;
  return { subject, html, text };
}

/**
 * After a one-click unsubscribe from an address whose plan is still running:
 * unsubscribing stops emails, not payments.
 */
export function planStillActiveEmail(opts: { renewal: string; accountUrl: string }) {
  const subject = `You've unsubscribed from ${siteConfig.name} alerts`;
  const first = `You've unsubscribed from ${siteConfig.name} alerts. ${opts.renewal}`;
  const html = layout(
    subject,
    `<p style="font-size:16px;line-height:1.6;margin:0 0 12px">${esc(first)}</p>
     <p style="font-size:16px;line-height:1.6;margin:0 0 20px">To stop being charged, cancel here:</p>
     <p style="margin:0 0 20px">${button(opts.accountUrl, "Cancel my plan")}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0">This is the only email about it. ${planLinkNoteHtml("button")}</p>`,
    planFooter(opts.accountUrl),
    "Unsubscribing stops the emails, not the payments.",
  );
  const text = `${first}\n\nTo stop being charged, cancel here: ${opts.accountUrl}\n${planLinkNote("link")}\n\n${planFooterText(opts.accountUrl)}`;
  return { subject, html, text };
}

/**
 * A plan was started at checkout with an address nobody has confirmed yet (any
 * address typed into the public trial form). Alerts wait for its confirmation;
 * a trial that is still unconfirmed shortly before it ends is canceled, so
 * nothing is charged. Sent when the plan starts and again on days 3 and 10 of
 * the trial. `confirmBy`: the last day to confirm (2 days before the trial
 * ends, see confirmDeadline); null without a trial.
 */
export function paidConfirmationEmail(opts: {
  confirmUrl: string; accountUrl: string; trialEndsAt: string | null; confirmBy: string | null; price: string; period: string;
}) {
  const p = siteConfig.premium;
  const subject = `Confirm your email for ${siteConfig.name} alerts`;
  const plan = `${siteConfig.name} ${p.name}`;
  const intro = opts.trialEndsAt
    ? `You started a ${p.trialDays}-day free trial of ${plan}. Confirm this address to start your alerts.`
    : `A ${plan} plan was started with this email address. Confirm this address to start your alerts.`;
  const terms = opts.trialEndsAt
    ? [
        `Your trial ends on ${formatDate(opts.trialEndsAt)}; then ${opts.price} ${opts.period}, renewing automatically until you cancel.`,
        `If you don't confirm by ${formatDate(opts.confirmBy ?? opts.trialEndsAt)}, we cancel the trial and nothing is charged.`,
      ]
    : [`The plan costs ${opts.price} ${opts.period}, renewing automatically until you cancel.`];
  const notYou = opts.trialEndsAt
    ? "Didn't start this? Ignore this email and nothing will be charged."
    : "Didn't start this? Cancel the plan from your account, or reply to this email and we'll help.";
  const cancelLine = "To cancel now, open your account and choose \u201cCancel plan\u201d.";
  const html = layout(
    subject,
    `<p style="font-size:16px;line-height:1.6;margin:0 0 16px">${esc(intro)}</p>
     <p style="margin:0 0 20px">${button(opts.confirmUrl, "Confirm my email")}</p>
     ${terms.map((l) => `<p style="font-size:16px;line-height:1.6;margin:0 0 12px">${esc(l)}</p>`).join("")}
     <p style="font-size:16px;line-height:1.6;margin:0 0 12px">${esc(notYou)}</p>
     <p style="font-size:14px;line-height:1.6;color:#566476;margin:0">To cancel now, <a href="${esc(opts.accountUrl)}" style="color:#566476">open your account</a> and choose \u201cCancel plan\u201d. ${planLinkNoteHtml("link")}</p>`,
    `You received this because this address was entered at checkout on ${esc(siteConfig.name)}.`,
    "Confirm this address to start your alerts.",
  );
  const text = `${intro}\n\nConfirm: ${opts.confirmUrl}\n\n${terms.join("\n\n")}\n\n${notYou}\n\n${cancelLine} Your account: ${opts.accountUrl}\n${planLinkNote("link")}\n\n${postal()}`;
  return { subject, html, text };
}

/** The one email promised to the early-access list: alerts are open. */
export function alertsOpenEmail(opts: { trialUrl: string; unsubscribeUrl: string }) {
  const p = siteConfig.premium;
  const subject = `${siteConfig.name} ${p.name} is open`;
  const lines = [
    `You joined the early-access list for ${siteConfig.name} ${p.name.toLowerCase()}. They're open now: new vacancies that match your saved searches, by email, daily or weekly.`,
    `You can start with a ${p.trialDays}-day free trial. A card is needed to start it. If you don't cancel during the trial, the plan costs ${p.priceSummary} ${EMAIL_TAX_NOTE} and renews until you cancel.`,
    `This is the one email we said we'd send. We won't email you about it again, and we'll delete your address from the early-access list 30 days from now unless you start a trial.`,
  ];
  const html = layout(
    subject,
    `<h1 style="font-family:${FONT};font-size:24px;line-height:1.3;margin:0 0 12px">${esc(p.name)} is open</h1>
     ${lines.map((l) => `<p style="font-size:16px;line-height:1.6;margin:0 0 12px">${esc(l)}</p>`).join("")}
     <p style="margin:8px 0 0">${button(opts.trialUrl, `Start my ${p.trialDays}-day free trial`)}</p>`,
    `You received this because you joined the early-access list on ${esc(siteConfig.name)}. <a href="${esc(opts.unsubscribeUrl)}" style="color:#566476">Unsubscribe</a>.`,
  );
  const text = `${lines.join("\n\n")}\n\nStart your free trial: ${opts.trialUrl}\n\nUnsubscribe: ${opts.unsubscribeUrl}\n\n${postal()}`;
  return { subject, html, text };
}
