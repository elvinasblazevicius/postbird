import { matchLabel, matchSteps, type Reason } from "@/lib/matching/score";

/** How many reasons a card shows: the most telling ones come first (score.ts orders them). */
const SHOWN = 4;

/** Five steps, filled up to the match's strength: easy to compare at a glance, without a falsely exact percentage. */
export function MatchSteps({ score }: { score: number }) {
  const n = matchSteps(score);
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`Fit: ${n} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`h-2 w-4 rounded-sm ${i <= n ? "bg-remote" : "bg-rule"}`} />
      ))}
    </span>
  );
}

/** "Strong match" and why: what fits (check) and what's missing or worth checking (cross), under a vacancy's card. */
export function MatchReasons({ score, reasons }: { score: number; reasons: Reason[] }) {
  const label = matchLabel(score);
  return (
    <div className="mt-1.5 rounded-lg bg-mist px-4 py-2.5 text-sm">
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold text-ink">
        {label ?? "Possible match"} <MatchSteps score={score} />
      </p>
      {reasons.length ? (
        <ul className="mt-1 space-y-0.5">
          {reasons.slice(0, SHOWN).map((r) => (
            <li key={r.text} className="flex items-start gap-2 text-ink">
              <svg viewBox="0 0 16 16" aria-hidden="true" className={`mt-[3px] h-3.5 w-3.5 shrink-0 ${r.ok ? "text-remote" : "text-[#9b1c1c]"}`}>
                {r.ok ? <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  : <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
              </svg>
              <span><span className="sr-only">{r.ok ? "Fits: " : "Check: "}</span>{r.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-0.5 text-slate">Close to the work on your CV.</p>
      )}
    </div>
  );
}
