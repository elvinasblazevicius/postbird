"use client";

/** The CV forms on the account page: upload (or paste) and delete. See src/app/cv-actions.ts. */
import { useActionState, useState } from "react";
import type { FormState } from "@/app/actions";
import { deleteCvAction, saveCvAction } from "@/app/cv-actions";

const initial: FormState = { status: "idle", message: "" };
const primary = "rounded-lg bg-brand px-5 py-2.5 text-[0.95rem] font-semibold text-white hover:bg-accent disabled:opacity-60";
const secondary = "rounded-lg border border-rule bg-paper px-4 py-2 text-sm font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60";

function Message({ state }: { state: FormState }) {
  if (state.status === "idle") return null;
  return (
    <p role={state.status === "error" ? "alert" : "status"} className={`mt-3 text-sm ${state.status === "error" ? "text-[#9b1c1c]" : "text-remote"}`}>
      {state.message}
    </p>
  );
}

export function CvUploadForm({ t, replacing }: { t: string; replacing?: boolean }) {
  const [state, action, pending] = useActionState(saveCvAction, initial);
  const [paste, setPaste] = useState(false);
  return (
    <form action={action} className="mt-4">
      <input type="hidden" name="t" value={t} />
      {paste ? (
        <label className="block text-sm font-medium text-ink">
          Your CV&apos;s text
          <textarea name="text" rows={10} maxLength={30000} required className="mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-[0.95rem] text-ink focus:border-accent focus:outline-none" />
        </label>
      ) : (
        <label className="block text-sm font-medium text-ink">
          {replacing ? "New CV file" : "Your CV file"} <span className="font-normal text-slate">(PDF, Word .docx or .txt, up to 2 MB)</span>
          <input name="file" type="file" required accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
            className="mt-1 block w-full rounded-lg border border-rule bg-paper text-[0.95rem] text-ink file:mr-3 file:border-0 file:border-r file:border-rule file:bg-mist file:px-4 file:py-2.5 file:font-semibold file:text-ink" />
        </label>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <button disabled={pending} className={primary}>{pending ? "Reading your CV…" : replacing ? "Replace my CV" : "Match my CV"}</button>
        <button type="button" onClick={() => setPaste(!paste)} className="text-sm text-accent underline underline-offset-2">
          {paste ? "Upload a file instead" : "Paste the text instead"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function CvDeleteButton({ t }: { t: string }) {
  const [state, action, pending] = useActionState(deleteCvAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="t" value={t} />
      <button disabled={pending} className={secondary}>{pending ? "Deleting…" : "Delete my CV"}</button>
      <Message state={state} />
    </form>
  );
}
