/**
 * The CV as the AI sees it (ai.ts): contact and identity details removed on our server first. Gone:
 * the name (the CV's first line, and wherever else it appears), email addresses, phone numbers, web
 * links, lines labelled with an address, date of birth, ID or passport number, marital status, gender,
 * health or other personal details, a "Name:" line, a date of birth inside a line, and photo captions.
 * Other details written in the text (a referee's name, an unlabelled address) can stay: the site says so.
 * Kept on purpose: nationality, which decides who may apply to "nationals only" posts. Pure, so it is
 * unit-tested.
 */
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b(?:linkedin|github|twitter|x|facebook|instagram)\.com\/\S*/gi;
// Seven digits or more, with the usual separators: phone numbers (years and date ranges are shorter).
const PHONE = /(?:\+|00)?\d(?:[\s().-]*\d){6,}/g;
/** Lines that hold personal details, whole: "Address: …", "Date of birth: 3 May 1990", "Passport No …". */
const PERSONAL_LINE = /^\s*(?:(?:home |postal |permanent |street )?address|date of birth|d\.?o\.?b\.?|born|birth ?date|place of birth|age|passport(?: no\.?| number)?|id (?:no\.?|number)|national id|social security|marital status|civil status|gender|sex|photo|picture|religion|driving licen[cs]e no|skype|whatsapp|telegram|phone|telephone|tel|mobile|cell(?:phone)?|fax)\b.*$|^\s*(?:health(?: status)?|medical(?: conditions?| history)?|disabilit(?:y|ies)|personal(?: details| information| data)?)\s*:.*$/gim;
/** A "Name: …" line anywhere ("Name: Li Wei"), not only the first line. */
const NAME_LINE = /^\s*(?:full )?name\s*:.*$/gim;
/** A date of birth inside a line ("…, born on 3 May 1990, …"). */
const BIRTH_INLINE = /\b(?:date of birth|d\.o\.b\.?|born on|born:)\s*:?\s*[\p{L}\d ,./-]{4,30}/giu;
const HEADING = /\b(curriculum|vitae|resume|résumé|cv|profile|summary|contact|experience|education|skills|objective|personal)\b/i;

/** Words of job titles and CV headings: a first line holding one is not a name ("Senior Fraud Analyst"). */
const NOT_NAME = /^(?:senior|junior|chief|head|lead|principal|deputy|assistant|associate|officer|manager|director|analyst|specialist|consultant|coordinator|engineer|adviser|advisor|expert|investigator|developer|economist|lawyer|nurse|doctor|teacher|researcher|accountant|auditor|administrator|programme|program|project|data|fraud|finance|financial|human|resources|legal|technical|international|national|regional|global|public|health|security|protection|development|humanitarian|policy|communications?|monitoring|evaluation|sales|marketing|business|operations|logistics|procurement|graduate|student|intern|profile|contact|details)$/i;
const CV_TITLE = /^(?:curriculum vitae|resume|résumé|cv|personal details)$/i;

/** The CV's name line: the first line (or the one after a "Curriculum vitae" title) when it looks like a name. */
export function nameLine(text: string): string | null {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 2);
  const first = lines[0] && CV_TITLE.test(lines[0]) ? lines[1] ?? "" : lines[0] ?? "";
  const clean = first.replace(/^(?:name|full name)\s*:\s*/i, "").replace(/\s+[|–—-]\s+.*$|,.*$/, "").trim();
  const words = clean.split(/\s+/);
  if (words.length < 2 || words.length > 5 || /\d/.test(clean) || HEADING.test(clean) || clean.length > 60) return null;
  if (words.some((w) => NOT_NAME.test(w.replace(/[^\p{L}]/gu, "")))) return null;
  if (!words.every((w) => /^[\p{Lu}][\p{L}'’.-]*$/u.test(w) || /^[\p{Lu}'’.-]+$/u.test(w))) return null;
  return clean;
}

export function redactCv(text: string): string {
  let out = text.replace(EMAIL, "[email]").replace(URL_RE, "[link]");
  const name = nameLine(text);
  if (name) {
    // The whole name, and each of its longer parts (a surname alone in "Ms Smith"), wherever it appears.
    const parts = [name, ...name.split(/\s+/).filter((w) => w.replace(/\W/g, "").length >= 3)];
    for (const p of parts) out = out.replace(new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "[name]");
  }
  return out
    .replace(PERSONAL_LINE, "[personal details removed]")
    .replace(NAME_LINE, "[name]")
    .replace(BIRTH_INLINE, "[date of birth removed]")
    // A number with an international prefix, or eight digits or more that aren't a range of years ("2015 - 2020").
    .replace(PHONE, (m) => (/^(?:\+|00)/.test(m) || (m.replace(/\D/g, "").length >= 8 && !/(?:^|\D)(?:19|20)\d{2}(?:\D|$)/.test(m)) ? "[phone]" : m))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
