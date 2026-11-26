import { describe, expect, it } from "vitest";
import type { TaskEvent } from "./types.ts";
import {
  deepSeekCostFromEvents,
  formatCny,
  isDeepSeekPeak,
} from "./deepseek-pricing.ts";

function resultEvent(
  ts: number,
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
  },
): TaskEvent {
  return {
    id: 1,
    taskId: "t1",
    ts,
    kind: "result",
    level: "info",
    payload: JSON.stringify({ costUsd: 99, usage }),
  };
}

// 2026-11-26 is a Thursday.
const PEAK = Date.parse("2026-11-26T10:00:00+08:00");
const OFF_PEAK = Date.parse("2026-11-26T20:00:00+08:00");
const WEEKEND = Date.parse("2026-11-28T10:00:00+08:00");

describe("deepseek pricing", () => {
  it("detects peak and off-peak windows in Beijing time", () => {
    expect(isDeepSeekPeak(PEAK)).toBe(true);
    expect(isDeepSeekPeak(OFF_PEAK)).toBe(false);
    expect(isDeepSeekPeak(WEEKEND)).toBe(false);
  });

  it("prices flash at peak and off-peak rates", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 };
    expect(
      deepSeekCostFromEvents([resultEvent(PEAK, usage)], "deepseek-flash")?.cny,
    ).toBeCloseTo(10);
    expect(
      deepSeekCostFromEvents([resultEvent(OFF_PEAK, usage)], "deepseek-flash")
        ?.cny,
    ).toBeCloseTo(5);
  });

  it("prices pro differently", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 };
    expect(
      deepSeekCostFromEvents([resultEvent(PEAK, usage)], "deepseek-v4-pro")?.cny,
    ).toBeCloseTo(36);
  });

  it("prices cache reads at the cache-hit rate", () => {
    const usage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 1_000_000,
    };
    expect(
      deepSeekCostFromEvents([resultEvent(PEAK, usage)], "deepseek-flash")?.cny,
    ).toBeCloseTo(0.04);
  });

  it("returns null for an unknown model", () => {
    expect(
      deepSeekCostFromEvents(
        [resultEvent(PEAK, { inputTokens: 1, outputTokens: 1 })],
        "some-other-model",
      ),
    ).toBeNull();
  });

  it("formats CNY", () => {
    expect(formatCny(10)).toBe("¥10.00");
    expect(formatCny(0.05)).toBe("¥0.050");
    expect(formatCny(0)).toBe("—");
  });
});
