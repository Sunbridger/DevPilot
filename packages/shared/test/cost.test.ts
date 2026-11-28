import { describe, it, expect } from "vitest";
import { CNY_PER_USD, taskCostCny } from "../src/cost.ts";

describe("taskCostCny", () => {
  it("falls back to USD × 7.2 for unknown models", () => {
    expect(taskCostCny([], "claude-x", 2)).toBeCloseTo(2 * CNY_PER_USD);
    expect(taskCostCny([], null, 0)).toBe(0);
  });

  it("prefers the DeepSeek event estimate", () => {
    const events = [
      {
        kind: "result",
        ts: 0,
        payload: JSON.stringify({
          usage: { inputTokens: 1_000_000, outputTokens: 0 },
        }),
      },
    ];
    expect(taskCostCny(events, "deepseek-flash", 99)).toBeGreaterThan(0);
    expect(taskCostCny(events, "deepseek-flash", 99)).toBeLessThan(5);
  });

  it("falls back when result events carry no usage", () => {
    const events = [{ kind: "result", ts: 0, payload: null }];
    expect(taskCostCny(events, "deepseek-flash", 1)).toBeCloseTo(CNY_PER_USD);
  });
});
