import { describe, expect, it } from "vitest";
import type { TaskEvent } from "./types.ts";
import { hasUsage, usageFromEvents } from "./usage.ts";

function resultEvent(id: number, payload: unknown): TaskEvent {
  return {
    id,
    taskId: "t1",
    ts: id,
    kind: "result",
    level: "info",
    payload: JSON.stringify(payload),
  };
}

describe("usage from task events", () => {
  it("sums cost and tokens across agent sessions", () => {
    const events = [
      resultEvent(1, {
        costUsd: 0.07,
        usage: {
          inputTokens: 1000,
          outputTokens: 500,
          cacheReadTokens: 200,
          cacheCreationTokens: 100,
        },
      }),
      resultEvent(2, {
        costUsd: 0.15,
        usage: {
          inputTokens: 2000,
          outputTokens: 800,
          cacheReadTokens: 400,
          cacheCreationTokens: 50,
        },
      }),
    ];

    const usage = usageFromEvents(events);
    expect(usage.costUsd).toBeCloseTo(0.22);
    expect(usage.inputTokens).toBe(3000);
    expect(usage.outputTokens).toBe(1300);
    expect(usage.cacheReadTokens).toBe(600);
    expect(usage.cacheCreationTokens).toBe(150);
    expect(usage.totalTokens).toBe(5050);
    expect(hasUsage(usage)).toBe(true);
  });

  it("keeps cost when old result events have no usage", () => {
    const usage = usageFromEvents([resultEvent(1, { costUsd: 0.01 })]);
    expect(usage.costUsd).toBeCloseTo(0.01);
    expect(usage.totalTokens).toBe(0);
    expect(hasUsage(usage)).toBe(true);
  });

  it("ignores other event kinds and malformed payloads", () => {
    const usage = usageFromEvents([
      { id: 1, taskId: "t1", ts: 1, kind: "status", level: "info", payload: "{}" },
      { id: 2, taskId: "t1", ts: 2, kind: "result", level: "info", payload: "not-json" },
    ]);
    expect(hasUsage(usage)).toBe(false);
  });
});
