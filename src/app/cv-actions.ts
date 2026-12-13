"use server";

/** The CV on the account page (Premium): upload or paste, and delete. See src/lib/matching. */
import { refresh } from "next/cache";
import type { FormState } from "@/app/actions";
import { findByManageToken } from "@/lib/account";
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { CvError, deleteCv, extractCvText, getCv, saveCv, setAiConsent } from "@/lib/matching/cv";
import { describeFacts } from "@/lib/matching/facts";
import { safeRateLimit } from "@/lib/rate-limit";
import { siteConfig } from "@/lib/site";

const SERVER_ERROR = "Something went wrong on our side. Please try again in a minute.";
const INVALID_LINK: FormState = { status: "error", message: "This account link isn't valid any more. Ask for a new one below." };

export async function saveCvAction(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    const acct = await findByManageToken(String(form.get("t") ?? ""));
    if (!acct) return INVALID_LINK;
    if (!LIVE_STATUSES.includes(acct.billing_status)) return { status: "error", message: `Matching vacancies to your CV is part of ${siteConfig.premium.name}.` };
    if ((await safeRateLimit(`cv:${acct.id}`, 10, 3600)) === "limited") return { status: "error", message: "You've changed your CV many times this hour. Try again later." };
    const file = form.get("file");
    const pasted = String(form.get("text") ?? "").trim();
    let text: string;
    let name: string | null = null;
    if (file instanceof File && file.size > 0) {
      text = await extractCvText(file);
      name = file.name.slice(0, 120);
    } else if (pasted) {
      if (pasted.length < 200) return { status: "error", message: "That's very short for a CV. Paste all of it, or upload the file." };
      text = pasted;
    } else return { status: "error", message: "Choose your CV file, or paste its text." };
    // Adding a CV turns AI matching on: the form says so above its button and sends ai=on (a replacement
    // keeps the CV's current setting, including off).
    const agreed = form.get("ai") === "on";
    if (!agreed && !(await getCv(acct.id))?.ai_consent_at) return { status: "error", message: "Your CV is matched by AI: add it from your account page to turn AI matching on." };
    const facts = await saveCv(acct.id, text, name, agreed ? true : undefined);
    refresh();
    const read = describeFacts(facts);
    return { status: "success", message: `CV saved.${read ? ` We read: ${read}.` : ""} Your matches are ready within about two hours.` };
  } catch (e) {
    if (e instanceof CvError) return { status: "error", message: e.message };
    console.error("save cv failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
}

export async function deleteCvAction(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    const acct = await findByManageToken(String(form.get("t") ?? ""));
    if (!acct) return INVALID_LINK;
    await deleteCv(acct.id);
    refresh();
    return { status: "success", message: "Your CV and its matches are deleted." };
  } catch (e) {
    console.error("delete cv failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
}

/** AI matching on (consent given) or off (withdrawn): the "ai" field is "on" or "off". */
export async function setAiMatchingAction(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    const acct = await findByManageToken(String(form.get("t") ?? ""));
    if (!acct) return INVALID_LINK;
    const on = form.get("ai") === "on";
    if (on && !LIVE_STATUSES.includes(acct.billing_status)) return { status: "error", message: `Matching vacancies to your CV is part of ${siteConfig.premium.name}.` };
    await setAiConsent(acct.id, on);
    refresh();
    return { status: "success", message: on ? "AI matching is on. Your matches are ready within about two hours." : "AI matching is off: your CV isn't matched any more, and what the AI said about it is deleted." };
  } catch (e) {
    console.error("set ai matching failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
}
