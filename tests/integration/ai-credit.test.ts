/**
 * AI spend and out-of-credit warnings (src/lib/ai-credit.ts) against a real database.
 * Runs only with TEST_DATABASE_URL pointing at a THROWAWAY database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("AI credit on the admin page (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let lib: typeof import("@/lib/ai-credit");
  let ops: typeof import("@/lib/ops-events");

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    ({ sql } = await import("@/lib/db"));
    lib = await import("@/lib/ai-credit");
    ops = await import("@/lib/ops-events");
    await sql.unsafe("truncate ai_spend, ops_events; delete from settings where key = 'deepseek_balance'");
  });
  afterAll(async () => { await sql?.end?.(); });

  it("adds each run's Claude cost to this month and reports it with the budget", async () => {
    await lib.addAiSpend("claude", 1.25, 40);
    await lib.addAiSpend("claude", 0.5, 10);
    await lib.addAiSpend("claude", 0, 0);
    const s = await lib.aiStatus();
    expect(s.claudeMonthUsd).toBeCloseTo(1.75, 4);
    expect(s.claudeCalls).toBe(50);
    expect(s.budget).toBe(20);
    expect(s.deepseek).toBeNull();
  });

  it("records one open warning per service however often it is refused", async () => {
    await lib.noteOutOfCredit("claude");
    await lib.noteOutOfCredit("claude");
    await lib.noteOutOfCredit("deepseek");
    const open = await ops.openOpsEvents();
    expect(open.filter((o) => o.source === "ai")).toHaveLength(2);
    expect(open.find((o) => o.message === lib.OUT_OF_CREDIT.claude)?.count).toBe(2);
  });
});
