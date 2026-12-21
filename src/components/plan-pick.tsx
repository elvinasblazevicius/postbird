"use client";

import { useSyncExternalStore } from "react";
import siteConfig from "@site-config";
import { DEFAULT_PLAN, trialHref, type PlanChoiceValue } from "@/lib/early-access-copy";
import { TrackedLink } from "./tracking";

/**
 * The plan picked on the pricing page's Premium card, shared by its two tiles and its trial button:
 * the button opens /pricing/trial?plan=…, where the same plan is preselected. Without JavaScript the
 * tiles can't be picked and the button opens the trial page with the default plan.
 */
let picked: PlanChoiceValue = DEFAULT_PLAN;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
function pick(plan: PlanChoiceValue) {
  picked = plan;
  for (const fn of listeners) fn();
}
function usePicked() {
  return useSyncExternalStore(subscribe, () => picked, () => DEFAULT_PLAN);
}

/** The two plans as tiles to pick from, on the dark Premium card (3 months first). */
export function PlanTiles() {
  const plan = usePicked();
  const [m, q] = siteConfig.premium.plans;
  const tiles: { value: PlanChoiceValue; plan: typeof m | typeof q }[] = [{ value: "quarterly", plan: q }, { value: "monthly", plan: m }];
  return (
    <fieldset className="mt-4">
      <legend className="sr-only">Choose your plan</legend>
      <div className="grid grid-cols-2 gap-3">
        {tiles.map(({ value, plan: t }) => {
          const on = plan === value;
          return (
            // The badge sits on the tile's top edge, so both tiles' names and prices line up.
            <label
              key={value}
              className={`relative mt-2 flex cursor-pointer flex-col rounded-xl p-3.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-white ${on ? "bg-white/10 ring-2 ring-gold" : "bg-white/5 ring-1 ring-white/20 hover:ring-white/45"}`}
            >
              <span className="flex items-center justify-between gap-1.5 whitespace-nowrap text-sm font-medium text-[#c9d7f5]">
                {t.label}
                <input type="radio" name="pricing-plan" value={value} checked={on} onChange={() => pick(value)} className="h-4 w-4 shrink-0 accent-[var(--highlight)]" />
              </span>
              {t.note ? (
                // One badge, the same words as on the trial form ("Save 33%").
                <span className="absolute -top-2.5 left-3.5 whitespace-nowrap rounded-full bg-gold px-2 py-0.5 text-xs font-bold text-ink">{t.note}</span>
              ) : null}
              <span className="mt-1.5">
                <span className="font-display text-3xl font-semibold leading-none">{t.price}</span>
                <span className="mt-1 block text-sm text-[#c9d7f5]">{t.per === "month" ? "a month" : `for ${t.per}`}{"perMonth" in t && t.perMonth ? `, ${t.perMonth} a month` : ""}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The trial button on the same card: opens the trial page with the picked plan preselected. */
export function PlanTrialLink({ source, label }: { source: string; label: string }) {
  const plan = usePicked();
  return (
    <TrackedLink href={trialHref(plan)} event="premium_cta_click" source={source} className="btn btn-gold w-full">
      {label}
    </TrackedLink>
  );
}
