"use client";

/** The CV forms on the account page: upload (or paste) and delete. See src/app/cv-actions.ts. */
import { useActionState, useState } from "react";
import type { FormState } from "@/app/actions";
import { deleteCvAction, saveCvAction, setAiMatchingAction, setCvAnywhereAction } from "@/app/cv-actions";
import { notify } from "./account-forms";

const initial: FormState = { status: "idle", message: "" };
const primary = "btn btn-primary";
const secondary = "min-h-11 rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60";

function Message({ state }: { state: FormState }) {
  if (state.status === "idle") return null;
  return (
    <p role={state.status === "error" ? "alert" : "status"} className={`mt-3 text-sm ${state.status === "error" ? "text-[#9b1c1c]" : "text-remote"}`}>
      {state.message}
    </p>
  );
}

/** What AI matching does with the CV: the same words wherever someone is asked to agree. */
export const AI_MATCHING_TERMS =
  "Anthropic's Claude AI (United States) compares your CV with each vacancy's requirements and explains what you meet and what's missing. We remove your name and contact details from the top of your CV first, and Anthropic doesn't use your CV to train its models. Other details written in your CV, such as referees' names, can stay. Only add your own CV.";

const LEAVE_OUT = "Please leave out health details, religion, political views, union membership and photos: matching doesn't need them.";

/** `askAi`: not agreed to AI matching yet, so the box to agree is shown (and needed: matching is done by AI). */
export function CvUploadForm({ t, replacing, askAi, label }: { t: string; replacing?: boolean; askAi?: boolean; label?: string }) {
  const [state, action, pending] = useActionState(saveCvAction, initial);
  const [paste, setPaste] = useState(false);
  return (
    <form action={action} className="mt-4">
      <input type="hidden" name="t" value={t} />
      {paste ? (
        <label className="block text-sm font-medium text-ink">
          Your CV&apos;s text
          <textarea name="text" rows={10} maxLength={30000} required className="field mt-1" />
        </label>
      ) : (
        <label className="block text-sm font-medium text-ink">
          {replacing ? "New CV file" : "Your CV file"} <span className="font-normal text-slate">(PDF, Word .docx or .txt, up to 2 MB)</span>
          <input name="file" type="file" required accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
            className="mt-1 block w-full rounded-lg border border-rule bg-paper text-[0.95rem] text-ink file:mr-3 file:border-0 file:border-r file:border-rule file:bg-mist file:px-4 file:py-2.5 file:font-semibold file:text-ink" />
        </label>
      )}
      {askAi ? (
        <label className="mt-3 flex items-start gap-2.5 rounded-lg bg-mist p-3 text-sm text-ink">
          <input type="checkbox" name="ai" required className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-brand)]" />
          <span>
            <span className="font-semibold">I agree to AI matching.</span> {AI_MATCHING_TERMS}
            <span className="mt-1 block text-slate">{LEAVE_OUT}</span>
          </span>
        </label>
      ) : (
        // A replacement keeps the consent given before; the reminder of what to leave out is shown every time.
        <p className="mt-3 text-sm text-slate">{LEAVE_OUT}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <button disabled={pending} className={primary}>{pending ? "Reading your CV…" : replacing ? "Replace my CV" : label ?? "Match my CV"}</button>
        <button type="button" onClick={() => setPaste(!paste)} className="text-sm text-accent underline underline-offset-2">
          {paste ? "Upload a file instead" : "Paste the text instead"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

/**
 * "Delete my CV": asks once more (it can't be undone: the text and every match go), then deletes. The page is drawn
 * again without the CV, and this button with it, so the message goes to the CV section's AccountNotice.
 */
export function CvDeleteButton({ t }: { t: string }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState(async (prev: FormState, form: FormData) => {
    const r = await deleteCvAction(prev, form);
    if (r.status === "success") notify({ area: "cv", message: r.message });
    return r;
  }, initial);
  if (!asking) {
    return <button type="button" onClick={() => setAsking(true)} className={secondary}>Delete my CV</button>;
  }
  return (
    <form action={action} className="rounded-lg border border-rule bg-mist p-3">
      <input type="hidden" name="t" value={t} />
      <p className="text-[0.95rem] text-ink">Delete your CV and its matches? This can&apos;t be undone.</p>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <button disabled={pending} className={`${secondary} hover:border-red-700 hover:text-red-700`}>{pending ? "Deleting…" : "Yes, delete my CV"}</button>
        <button type="button" disabled={pending} onClick={() => setAsking(false)} className="min-h-11 text-sm font-medium text-accent underline underline-offset-2">Keep it</button>
      </div>
      {state.status === "error" ? <Message state={state} /> : null}
    </form>
  );
}

/**
 * Where CV matches come from: the places of the member's saved searches (the default), or anywhere.
 * `places`: whether any saved search names a place (without one, matches are worldwide anyway).
 */
export function CvPlacesForm({ t, anywhere, places }: { t: string; anywhere: boolean; places: boolean }) {
  const [state, action, pending] = useActionState(setCvAnywhereAction, initial);
  return (
    <form action={action} className="mt-2">
      <input type="hidden" name="t" value={t} />
      <input type="hidden" name="anywhere" value={anywhere ? "off" : "on"} />
      <p className="text-sm text-slate">
        {!places
          ? "No saved search names a place, so CV matches come from anywhere. They leave out local-only posts, and follow any Hide choice all your searches make."
          : anywhere
            ? "CV matches come from anywhere. They follow the Hide choices all your searches make, and leave out local-only posts except in countries a search names."
            : "CV matches stay in the places your saved searches name and follow the Hide choices all of them make. Local-only posts are left out, except in countries a search names."}{" "}
        {places ? (
          <button disabled={pending} className="text-accent underline underline-offset-2 disabled:opacity-60 relative before:absolute before:-inset-x-1 before:-inset-y-3 before:content-['']">
            {pending ? "Saving…" : anywhere ? "Keep them to my searches' places" : "Show matches from anywhere"}
          </button>
        ) : null}
      </p>
      <Message state={state} />
    </form>
  );
}

/** Turning AI matching on for a saved CV (the button is the consent), or off. */
export function AiMatchingForm({ t, on }: { t: string; on: boolean }) {
  const [state, action, pending] = useActionState(setAiMatchingAction, initial);
  return (
    <form action={action} className={on ? "mt-3" : "mt-4 rounded-lg border border-accent/30 bg-mist p-4"}>
      <input type="hidden" name="t" value={t} />
      <input type="hidden" name="ai" value={on ? "off" : "on"} />
      {on ? (
        <p className="text-sm text-slate">
          AI matching is on: Anthropic&apos;s Claude compares your CV, without your name and contact details, with each vacancy.{" "}
          <button disabled={pending} className="text-accent underline underline-offset-2 disabled:opacity-60 relative before:absolute before:-inset-x-1 before:-inset-y-3 before:content-['']">{pending ? "Turning off…" : "Turn it off"}</button>{" "}
          (this stops matching your CV).
        </p>
      ) : (
        <>
          <p className="font-semibold text-ink">Turn on AI matching to see the vacancies that fit your CV</p>
          <p className="mt-1 text-sm text-ink">{AI_MATCHING_TERMS} You can turn it off at any time.</p>
          <button disabled={pending} className={`${primary} mt-3`}>{pending ? "Turning on…" : "Turn on AI matching"}</button>
        </>
      )}
      <Message state={state} />
    </form>
  );
}
