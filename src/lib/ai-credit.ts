/**
 * Keeping an eye on the paid AI services (Admin → Overview).
 *  - Claude (CV matching, src/lib/matching/ai.ts): the API can't tell an ordinary key how much credit is left,
 *    so each matching run adds what it cost to this month's total (ai_spend), compared on the admin page with
 *    AI_MONTHLY_BUDGET_USD (default 20; set it to the monthly spend limit in the Claude Console).
 *  - DeepSeek (vacancy details, src/lib/feeds/ai-extract.ts and education.ts): its balance is read from its
 *    API at each scheduled import and kept in settings.
 *  - Either service refusing a call for lack of credit (or over a spend limit) records an open warning
 *    (ops_events, source "ai") at once, so it shows in red until marked dealt with.
 */
import { sql } from "@/lib/db";
import { recordOpsEvent } from "@/lib/ops-events";

export type AiProvider = "claude" | "deepseek";

export const OUT_OF_CREDIT: Record<AiProvider, string> = {
  claude: "Claude API refused a call: out of credit or over the spend limit. CV matching has stopped until you top up or raise the limit in the Claude Console.",
  deepseek: "DeepSeek refused a call: out of balance. Vacancy details aren't filled in until you top up at platform.deepseek.com.",
};

/**
 * Whether a refused call means no credit: Claude answers 402 for a billing problem and 400 with a message
 * about the credit balance or a spend limit; DeepSeek answers 402 ("Insufficient Balance").
 */
export function isCreditError(provider: AiProvider, status: number, body: string): boolean {
  if (status === 402) return true;
  return provider === "claude" && status === 400 && /credit balance|spend limit|usage limit|billing/i.test(body);
}

/** Records the open warning for a refused call (never throws). */
export async function noteOutOfCredit(provider: AiProvider): Promise<void> {
  await recordOpsEvent("ai", OUT_OF_CREDIT[provider]);
}

/** Adds a run's cost to this month's total (never throws: a cost note must not stop the work). */
export async function addAiSpend(provider: AiProvider, usd: number, calls: number): Promise<void> {
  if (!(usd > 0) && !(calls > 0)) return;
  try {
    await sql`
      insert into ai_spend (month, provider, usd, calls) values (date_trunc('month', now())::date, ${provider}, ${usd}, ${calls})
      on conflict (month, provider) do update set usd = ai_spend.usd + excluded.usd, calls = ai_spend.calls + excluded.calls, updated_at = now()`;
  } catch (e) {
    console.warn("AI spend not recorded:", (e as Error).message);
  }
}

/**
 * The free CV checks' share of the month's Claude spend (src/lib/matching/free-check.ts): counted in
 * the "claude" total above as well, and kept on its own row so the free checks can be held to a part
 * of the budget and never use up what paying members' matching needs.
 */
export async function addFreeCheckSpend(usd: number, calls: number): Promise<void> {
  if (!(usd > 0) && !(calls > 0)) return;
  try {
    await sql`
      insert into ai_spend (month, provider, usd, calls) values (date_trunc('month', now())::date, 'claude_free', ${usd}, ${calls})
      on conflict (month, provider) do update set usd = ai_spend.usd + excluded.usd, calls = ai_spend.calls + excluded.calls, updated_at = now()`;
  } catch (e) {
    console.warn("Free check spend not recorded:", (e as Error).message);
  }
}

/** This month's spend on free CV checks, in US dollars. */
export async function freeCheckMonthUsd(): Promise<number> {
  const [row] = await sql<{ usd: string }[]>`select usd::text as usd from ai_spend where provider = 'claude_free' and month = date_trunc('month', now())::date`;
  return Number(row?.usd ?? 0);
}

const DEEPSEEK_BALANCE_KEY = "deepseek_balance";
export type DeepSeekBalance = { amount: number; currency: string; available: boolean; at: string };

/** Reads DeepSeek's balance and keeps it (scheduled imports only; needs DEEPSEEK_API_KEY). Never throws. */
export async function checkDeepSeekBalance(): Promise<DeepSeekBalance | null> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.deepseek.com/user/balance", { headers: { authorization: `Bearer ${key}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { is_available?: boolean; balance_infos?: { currency?: string; total_balance?: string }[] };
    const info = data.balance_infos?.find((b) => b.currency === "USD") ?? data.balance_infos?.[0];
    if (!info) return null;
    const balance: DeepSeekBalance = { amount: Number(info.total_balance ?? 0), currency: info.currency ?? "USD", available: data.is_available !== false, at: new Date().toISOString() };
    await sql`
      insert into settings (key, value, updated_at) values (${DEEPSEEK_BALANCE_KEY}, ${JSON.stringify(balance)}, now())
      on conflict (key) do update set value = excluded.value, updated_at = now()`;
    return balance;
  } catch (e) {
    console.warn("DeepSeek balance not read:", (e as Error).message);
    return null;
  }
}

/** Below these, the admin page warns (amber) and alarms (red). */
export const DEEPSEEK_LOW = 2;
export const DEEPSEEK_EMPTY = 0.5;

/** This month's Claude budget in US dollars (AI_MONTHLY_BUDGET_USD, default 20). */
export function aiMonthlyBudget(): number {
  const n = Number(process.env.AI_MONTHLY_BUDGET_USD);
  return Number.isFinite(n) && n > 0 ? n : 20;
}

export type AiStatus = { claudeMonthUsd: number; claudeCalls: number; budget: number; deepseek: DeepSeekBalance | null };

/** What the admin page shows (zeros and null before migration 050 or the first run). */
export async function aiStatus(): Promise<AiStatus> {
  const [spend, balance] = await Promise.all([
    sql<{ usd: string; calls: number }[]>`
      select usd::text as usd, calls from ai_spend where provider = 'claude' and month = date_trunc('month', now())::date`.catch(() => []),
    sql<{ value: string }[]>`select value from settings where key = ${DEEPSEEK_BALANCE_KEY}`.catch(() => []),
  ]);
  let deepseek: DeepSeekBalance | null = null;
  try {
    deepseek = balance[0] ? (JSON.parse(balance[0].value) as DeepSeekBalance) : null;
  } catch {
    deepseek = null;
  }
  return { claudeMonthUsd: Number(spend[0]?.usd ?? 0), claudeCalls: spend[0]?.calls ?? 0, budget: aiMonthlyBudget(), deepseek };
}

/**
 * Netlify credits (Personal plan: NETLIFY_MONTHLY_CREDITS, default 1,000, reset on NETLIFY_BILLING_DAY, default the
 * 12th). Netlify has no API for the balance, so this counts what is known here: production deploys recorded by the
 * build (scripts/record-deploy.mjs) at NETLIFY_CREDITS_PER_DEPLOY each (default 15). Traffic (requests, bandwidth,
 * server time) is on Netlify's usage page only.
 */
/** deploys and deployCredits are null when the count couldn't be read (shown as "not available", never as 0). */
export type NetlifyStatus = { since: Date; deploys: number | null; perDeploy: number; deployCredits: number | null; monthly: number };

const envNumber = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** The start of the current billing period: the last billing day, at midnight UTC. */
export function billingPeriodStart(now = new Date(), day = envNumber(process.env.NETLIFY_BILLING_DAY, 12)): Date {
  const d = Math.min(28, Math.max(1, Math.round(day)));
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), d));
  if (start > now) start.setUTCMonth(start.getUTCMonth() - 1);
  return start;
}

export async function netlifyStatus(): Promise<NetlifyStatus> {
  const since = billingPeriodStart();
  const perDeploy = envNumber(process.env.NETLIFY_CREDITS_PER_DEPLOY, 15);
  const monthly = envNumber(process.env.NETLIFY_MONTHLY_CREDITS, 1000);
  const rows = await sql<{ n: number }[]>`select count(*)::int as n from netlify_deploys where at >= ${since}`.catch(() => null);
  const deploys = rows ? rows[0]?.n ?? 0 : null;
  return { since, deploys, perDeploy, deployCredits: deploys === null ? null : deploys * perDeploy, monthly };
}
