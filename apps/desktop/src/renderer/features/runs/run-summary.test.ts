import { describe, expect, it } from "vitest";
import type { TaskDetail, TaskEvent } from "../../lib/types.ts";
import { runElapsedMs } from "./run-summary.ts";

function task(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: "t1",
    issueId: "i1",
    origin: "manual",
    status: "COMPLETED",
    step: null,
    attempt: 0,
    maxAttempts: 2,
    startedAt: 1_000,
    finishedAt: 61_000,
    ...overrides,
  } as TaskDetail;
}

function event(id: number, kind: string, payload: unknown): TaskEvent {
  return {
    id,
    taskId: "t1",
    ts: id,
    kind,
    level: "info",
    payload: JSON.stringify(payload),
  };
}

describe("runElapsedMs", () => {
  it("sums per-step execution time when status events exist", () => {
    const events = [
      event(1_000, "status", { status: "QUEUED" }),
      event(6_000, "status", { status: "PLANNING" }),
      event(16_000, "status", { status: "PLAN_REVIEW" }),
      event(26_000, "status", { status: "EXECUTING" }),
      event(36_000, "status", { status: "VERIFYING" }),
      event(41_000, "status", { status: "COMPLETED" }),
    ];
    expect(runElapsedMs(task(), events, 41_000)).toBe(30_000);
  });

  it("falls back to wall clock when events are missing", () => {
    expect(runElapsedMs(task(), [], 61_000)).toBe(60_000);
  });

  it("returns null when there is neither events nor a start time", () => {
    expect(runElapsedMs(task({ startedAt: null }), [], 61_000)).toBeNull();
  });
});
