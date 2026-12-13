import { describe, expect, it } from "vitest";
import { isCreditError } from "@/lib/ai-credit";

describe("spotting an AI service out of credit", () => {
  it("knows Claude's billing and spend-limit refusals from other errors", () => {
    expect(isCreditError("claude", 402, "")).toBe(true);
    expect(isCreditError("claude", 400, '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}')).toBe(true);
    expect(isCreditError("claude", 400, "You have reached your specified workspace spend limit.")).toBe(true);
    expect(isCreditError("claude", 400, "max_tokens: Field required")).toBe(false);
    expect(isCreditError("claude", 429, "rate limited")).toBe(false);
    expect(isCreditError("claude", 529, "overloaded")).toBe(false);
  });
  it("knows DeepSeek's insufficient balance", () => {
    expect(isCreditError("deepseek", 402, "")).toBe(true);
    expect(isCreditError("deepseek", 400, "credit balance")).toBe(false);
  });
});
