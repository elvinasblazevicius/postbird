/**
 * The subscriber's CV: its text read from the uploaded file (PDF, Word or plain text) on our
 * server, then the file is discarded. Only the text is stored (subscriber_cvs); the matching job
 * (run.ts) reads it there. Deleting it removes the text and every match.
 */
import { sql } from "@/lib/db";
import { cvFacts, type CvFacts } from "./facts";

export const CV_MAX_BYTES = 2 * 1024 * 1024;
/** Enough for a long CV; the rest is cut. */
const MAX_CHARS = 30_000;

export type SavedCv = { file_name: string | null; facts: CvFacts; chars: number; updated_at: Date; matched_at: Date | null; ai_consent_at: Date | null; match_asked_at?: Date | null };

export class CvError extends Error {}

export function cleanCvText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_CHARS);
}

/** The text of an uploaded CV. Throws CvError with a message for the person. */
export async function extractCvText(file: File): Promise<string> {
  if (!file.size) throw new CvError("Choose your CV file first.");
  if (file.size > CV_MAX_BYTES) throw new CvError("That file is over 2 MB. Save your CV as a smaller PDF or Word file, or paste its text.");
  const name = file.name.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  try {
    if (name.endsWith(".pdf") || file.type === "application/pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(bytes);
      // Page by page: merged pages lose their line breaks, which the facts need (studies are told apart by line).
      text = (await extractText(pdf, { mergePages: false })).text.join("\n\n");
    } else if (name.endsWith(".docx") || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
      const mammoth = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    } else if (name.endsWith(".txt") || file.type.startsWith("text/")) {
      text = new TextDecoder().decode(bytes);
    } else {
      throw new CvError("Upload a PDF, a Word file (.docx) or a text file.");
    }
  } catch (e) {
    if (e instanceof CvError) throw e;
    throw new CvError("We couldn't read that file. Try saving it again as a PDF, or paste the text instead.");
  }
  const clean = cleanCvText(text);
  if (clean.length < 200) throw new CvError("We found almost no text in that file (a scanned CV is a picture). Upload a PDF with selectable text, or paste the text instead.");
  return clean;
}

/**
 * Saves the CV's text. `aiConsent`: true when the person agreed to AI matching with this upload
 * (ai.ts; matching needs it); undefined keeps what they chose before. A new CV is judged again
 * from the start.
 */
export async function saveCv(subscriberId: number, text: string, fileName: string | null, aiConsent?: boolean): Promise<CvFacts> {
  const clean = cleanCvText(text);
  const facts = cvFacts(clean);
  const consent = aiConsent ? new Date() : null;
  await sql`
    insert into subscriber_cvs (subscriber_id, cv_text, file_name, facts, updated_at, ai_consent_at)
    values (${subscriberId}, ${clean}, ${fileName}, ${sql.json(facts as never)}, now(), ${consent})
    on conflict (subscriber_id) do update set cv_text = excluded.cv_text, file_name = excluded.file_name, facts = excluded.facts, updated_at = now(),
      ai_consent_at = case when ${aiConsent ?? null}::boolean then excluded.ai_consent_at else subscriber_cvs.ai_consent_at end`;
  await sql`delete from cv_job_reviews where subscriber_id = ${subscriberId}`;
  return facts;
}

/**
 * Turns AI matching on or off for the saved CV. Off stops matching and forgets everything the AI
 * said about it (its matches go at the next run); on matches it within about two hours.
 */
export async function setAiConsent(subscriberId: number, on: boolean): Promise<void> {
  await sql`update subscriber_cvs set ai_consent_at = ${on ? new Date() : null}, matched_at = null where subscriber_id = ${subscriberId}`;
  if (!on) {
    await sql`delete from cv_job_reviews where subscriber_id = ${subscriberId}`;
    await sql`delete from cv_matches where subscriber_id = ${subscriberId}`;
  }
}

/** CV matches from anywhere (`on`) or only in the places of the member's saved searches; matched again at the next run. */
export async function setCvMatchAnywhere(subscriberId: number, on: boolean): Promise<void> {
  await sql`update subscribers set cv_match_anywhere = ${on} where id = ${subscriberId}`;
  // match_asked_at: when it was asked for, so the account page can tell "being matched" from "taking longer than usual".
  await sql`update subscriber_cvs set matched_at = null, match_asked_at = now() where subscriber_id = ${subscriberId}`;
}

export async function deleteCv(subscriberId: number): Promise<void> {
  // A free CV check's count goes with the CV; that the check was used stays, so it is offered once.
  await sql`update subscribers set free_cv_check_count = null where id = ${subscriberId} and free_cv_check_count is not null`.catch(() => {});
  await sql`delete from cv_job_reviews where subscriber_id = ${subscriberId}`;
  await sql`delete from cv_matches where subscriber_id = ${subscriberId}`;
  await sql`delete from subscriber_cvs where subscriber_id = ${subscriberId}`;
}

export async function getCv(subscriberId: number): Promise<SavedCv | null> {
  const [row] = await sql<SavedCv[]>`
    select file_name, facts, length(cv_text)::int as chars, updated_at, matched_at, ai_consent_at, match_asked_at
    from subscriber_cvs where subscriber_id = ${subscriberId}`;
  return row ?? null;
}
