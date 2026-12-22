import Link from "next/link";
import { BILLING_LIVE } from "@/lib/billing/live";
import { EARLY_ACCESS_BUTTON, TRIAL_NOTE } from "@/lib/early-access-copy";
import { siteConfig } from "@/lib/site";
import { PLAN_GRID, MemberAction, MemberBadge, MemberNote, PlanCard, PremiumBadge } from "./premium-card";
import { WeeklyFormNote } from "./token-forms";
import { TrackedLink } from "./tracking";

/**
 * The two plans side by side on the home page and /alerts: Free on the left, Premium on the right (first on phones,
 * with a link at the top straight to the free one, so it is never missed). What each holds is in premium-card.tsx.
 * `weeklyForm`: the sign-up form in the Free card (/alerts) instead of a link to it. `onBand`: on the home page's
 * blue band.
 */
export function AlertsChoice({ weeklyHref, trialHref, source, onBand = false, weeklyForm }: { weeklyHref: string; trialHref: string; source: string; onBand?: boolean; weeklyForm?: React.ReactNode }) {
  const p = siteConfig.premium;
  return (
    <div>
      {/* Phones and small tablets: the free option is a screen further down, so say at once that it exists. */}
      <p className={`mb-3 text-sm md:hidden ${onBand ? "text-white/90" : "text-slate"}`}>
        Prefer free?{" "}
        <a href={weeklyForm ? "#alert-signup" : weeklyHref} className={`font-semibold underline underline-offset-2 ${onBand ? "text-white" : "text-accent"}`}>Get the weekly email, no card needed</a>
      </p>
      <div className={PLAN_GRID}>
        <PlanCard
          plan="free"
          id={weeklyForm ? "alert-signup" : undefined}
          className="max-md:order-2"
          action={weeklyForm ?? <Link href={weeklyHref} className="btn btn-outline w-full">Get the free weekly email</Link>}
          note={weeklyForm ? <WeeklyFormNote /> : "Unsubscribe any time."}
        />
        <PlanCard
          plan="premium"
          className="max-md:order-1"
          badge={BILLING_LIVE ? <MemberBadge>{p.trialDays} days free</MemberBadge> : <PremiumBadge>Coming soon</PremiumBadge>}
          action={
            <MemberAction><TrackedLink href={trialHref} event="premium_cta_click" source={source} className="btn btn-gold w-full">
              {BILLING_LIVE ? `Try ${p.name} free for ${p.trialDays} days` : EARLY_ACCESS_BUTTON}
            </TrackedLink></MemberAction>
          }
          note={BILLING_LIVE ? <MemberNote>{TRIAL_NOTE}</MemberNote> : `${p.trialDays}-day free trial at launch.`}
        />
      </div>
    </div>
  );
}
