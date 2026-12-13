/**
 * This month's AI spend for Admin → Overview, read so that a failure shows (server only). aiStatus() in
 * src/lib/ai-credit.ts answers with zeros when the database can't be read, which would let the overview say
 * "all is well" without having looked; this one throws, and the page lists it under "Couldn't check".
 */
import { aiMonthlyBudget, type DeepSeekBalance } from "@/lib/ai-credit";
import { sql } from "@/lib/db";

export type AiSpend = {
  claudeMonthUsd: number;
  claudeCalls: number;
  /** The free CV checks' share of the Claude total (provider 'claude_free'), or null when there is no such row. */
  freeChecksUsd: number | null;
  budget: number;
  deepseek: DeepSeekBalance | null;
};

/** What nothing could be read looks like: zeros, shown beside "Couldn't check". */
export const NO_AI_SPEND = (): AiSpend => ({ claudeMonthUsd: 0, claudeCalls: 0, freeChecksUsd: null, budget: aiMonthlyBudget(), deepseek: null });

export async function aiSpendStrict(): Promise<AiSpend> {
  const [spend, balance] = await Promise.all([
    sql<{ provider: string; usd: string; calls: number }[]>`
      select provider, usd::text as usd, calls from ai_spend
      where provider in ('claude', 'claude_free') and month = date_trunc('month', now())::date`,
    // The same row src/lib/ai-credit.ts writes at each scheduled import.
    sql<{ value: string }[]>`select value from settings where key = 'deepseek_balance'`,
  ]);
  let deepseek: DeepSeekBalance | null = null;
  try {
    deepseek = balance[0] ? (JSON.parse(balance[0].value) as DeepSeekBalance) : null;
  } catch {
    deepseek = null;
  }
  const claude = spend.find((r) => r.provider === "claude");
  const free = spend.find((r) => r.provider === "claude_free");
  return { claudeMonthUsd: Number(claude?.usd ?? 0), claudeCalls: claude?.calls ?? 0, freeChecksUsd: free ? Number(free.usd) : null, budget: aiMonthlyBudget(), deepseek };
}
