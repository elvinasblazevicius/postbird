import { matchLabel, matchSteps, type Reason } from "@/lib/matching/score";

/** How many reasons a card shows: the most telling ones come first (score.ts orders them). */
const SHOWN = 5;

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

/** How each reason looks: met (tick), partly met (half circle), missing (cross), to check (question mark). */
type Kind = "met" | "partial" | "missing" | "check";
const kindOf = (r: Reason): Kind => r.level ?? (r.ok ? "met" : "missing");
const KIND: Record<Kind, { color: string; sr: string; icon: React.ReactNode }> = {
  met: { color: "text-remote", sr: "Meets: ", icon: <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /> },
  partial: { color: "text-[#a15c00]", sr: "Partly meets: ", icon: <><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" /></> },
  missing: { color: "text-[#9b1c1c]", sr: "Missing: ", icon: <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /> },
  check: { color: "text-slate", sr: "Check: ", icon: <><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M6.3 6.3a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.5-.7 1v.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><circle cx="8" cy="11.6" r=".9" fill="currentColor" /></> },
};

/** "Strong match" and why: each requirement met, partly met, missing or to check, under a vacancy's card. */
export function MatchReasons({ score, reasons }: { score: number; reasons: Reason[] }) {
  const label = matchLabel(score);
  return (
    <div className="mt-1.5 rounded-lg bg-mist px-4 py-2.5 text-sm">
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold text-ink">
        {label ?? "Possible match"} <MatchSteps score={score} />
      </p>
      {reasons.length ? (
        <ul className="mt-1 space-y-0.5">
          {reasons.slice(0, SHOWN).map((r) => {
            const k = KIND[kindOf(r)];
            return (
              <li key={r.text} className="flex items-start gap-2 text-ink">
                <svg viewBox="0 0 16 16" aria-hidden="true" className={`mt-[3px] h-3.5 w-3.5 shrink-0 ${k.color}`}>{k.icon}</svg>
                <span><span className="sr-only">{k.sr}</span>{r.text}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-0.5 text-slate">Close to the work on your CV.</p>
      )}
    </div>
  );
}
