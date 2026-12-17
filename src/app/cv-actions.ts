"use server";

/**
 * The CV on the account page: upload or paste, and delete. Matching it is part of Premium; a confirmed
 * subscriber without a plan gets one free check (src/lib/matching/free-check.ts). See src/lib/matching.
 */
import { refresh } from "next/cache";
import type { FormState } from "@/app/actions";
import { findByManageToken } from "@/lib/account";
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { CvError, deleteCv, extractCvText, getCv, saveCv, setAiConsent, setCvMatchAnywhere } from "@/lib/matching/cv";
import { describeFacts } from "@/lib/matching/facts";
import { claimFreeCheck, FREE_CHECK, freeCheckReopens, freeCheckState } from "@/lib/matching/free-check";
import { safeRateLimit } from "@/lib/rate-limit";
import { siteConfig } from "@/lib/site";

const SERVER_ERROR = "Something went wrong on our side. Please try again in a minute.";
const INVALID_LINK: FormState = { status: "error", message: "This account link isn't valid any more. Ask for a new one below." };

export async function saveCvAction(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    const acct = await findByManageToken(String(form.get("t") ?? ""));
    if (!acct) return INVALID_LINK;
    const live = LIVE_STATUSES.includes(acct.billing_status);
    // Without a plan: the one free check, for a confirmed address, while it hasn't run yet.
    if (!live) {
      if (!FREE_CHECK.enabled || acct.status !== "confirmed" || acct.billing_status !== "none") return { status: "error", message: `Matching vacancies to your CV is part of ${siteConfig.premium.name}.` };
      if ((await freeCheckState(acct.id)).doneAt) return { status: "error", message: `You've used your free CV check. ${siteConfig.premium.name} compares your CV with new vacancies in the places you search, every day.` };
    }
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
    // The AI box ticked: consent to AI matching, which matching needs (a replacement keeps the earlier consent).
    const agreed = form.get("ai") === "on";
    if (!agreed && !(await getCv(acct.id))?.ai_consent_at) return { status: "error", message: "Tick the box to agree to AI matching: it's how your CV is matched." };
    if (!live) {
      // Taken only now, with a CV that could be read: "full" takes nothing (today's or this month's free checks are used up).
      const claim = await claimFreeCheck(acct.id);
      if (claim === "used") return { status: "error", message: `You've used your free CV check. ${siteConfig.premium.name} compares your CV with new vacancies in the places you search, every day.` };
      if (claim === "full-day") return { status: "error", message: "Today's free CV checks are used up, so your CV wasn't saved. Please try again tomorrow." };
      if (claim === "full-month") return { status: "error", message: `This month's free CV checks are used up, so your CV wasn't saved. Please try again from ${freeCheckReopens()}.` };
    }
    const facts = await saveCv(acct.id, text, name, agreed ? true : undefined);
    refresh();
    const read = describeFacts(facts);
    return {
      status: "success",
      message: `CV saved.${read ? ` We read: ${read}.` : ""} ${live ? "Your matches are ready within about two hours." : "Your free CV check is ready within about two hours, and we'll email you."}`,
    };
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

/** CV matches only in the places of the saved searches, or from anywhere: the "anywhere" field is "on" or "off". */
export async function setCvAnywhereAction(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    const acct = await findByManageToken(String(form.get("t") ?? ""));
    if (!acct) return INVALID_LINK;
    const on = form.get("anywhere") === "on";
    await setCvMatchAnywhere(acct.id, on);
    refresh();
    return { status: "success", message: on ? "CV matches now come from anywhere. They update within about two hours." : "CV matches now stay in the places of your saved searches. They update within about two hours." };
  } catch (e) {
    console.error("set cv anywhere failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
}

/** AI matching on (consent given) or off (withdrawn): the "ai" field is "on" or "off". */
export async function setAiMatchingAction(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    const acct = await findByManageToken(String(form.get("t") ?? ""));
    if (!acct) return INVALID_LINK;
    const on = form.get("ai") === "on";
    if (on && !LIVE_STATUSES.includes(acct.billing_status)) {
      // Without a plan, only while the free check is still to run.
      const free = await freeCheckState(acct.id);
      if (!free.usedAt || free.doneAt) return { status: "error", message: `Matching vacancies to your CV is part of ${siteConfig.premium.name}.` };
    }
    await setAiConsent(acct.id, on);
    refresh();
    return { status: "success", message: on ? "AI matching is on. Your matches are ready within about two hours." : "AI matching is off: your CV isn't matched any more, and what the AI said about it is deleted." };
  } catch (e) {
    console.error("set ai matching failed", (e as Error).message);
    return { status: "error", message: SERVER_ERROR };
  }
}
