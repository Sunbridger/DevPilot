import { describe, expect, it } from "vitest";
import type { TaskEvent, TaskStatus } from "../../lib/types.ts";
import {
  currentStepIndex,
  eventsForStep,
  stepState,
} from "./step-model.ts";

function task(status: TaskStatus, step: string | null = null) {
  return { status, step };
}

function event(id: number, kind: string, payload: unknown = null): TaskEvent {
  return {
    id,
    taskId: "t1",
    ts: id,
    kind,
    level: "info",
    payload: payload === null ? null : JSON.stringify(payload),
  };
}

describe("run step model", () => {
  it("maps task status to the current step", () => {
    expect(currentStepIndex(task("QUEUED"))).toBe(0);
    expect(currentStepIndex(task("PREPARING"))).toBe(0);
    expect(currentStepIndex(task("PLANNING"))).toBe(1);
    expect(currentStepIndex(task("PLAN_REVIEW"))).toBe(2);
    expect(currentStepIndex(task("EXECUTING"))).toBe(3);
    expect(currentStepIndex(task("VERIFYING"))).toBe(4);
    expect(currentStepIndex(task("COMPLETED"))).toBe(5);
  });

  it("attributes a failure to the step that failed", () => {
    expect(currentStepIndex(task("FAILED", "CREATE_WORKTREE"))).toBe(0);
    expect(currentStepIndex(task("FAILED", "RUN_PLAN"))).toBe(1);
    expect(currentStepIndex(task("FAILED", "RUN_EXECUTE"))).toBe(3);
    expect(currentStepIndex(task("FAILED", "VERIFY_TESTS"))).toBe(4);
  });

  it("infers the failed step from logs when the task step is null", () => {
    const events = [
      event(1, "status", { status: "QUEUED" }),
      event(2, "status", { status: "PLANNING" }),
      event(3, "status", { status: "FAILED" }),
      event(4, "error", { message: "boom" }),
    ];
    expect(currentStepIndex(task("FAILED"), events)).toBe(1);
    expect(stepState(task("FAILED"), 1, events)).toBe("failed");
    expect(stepState(task("FAILED"), 3, events)).toBe("pending");
  });

  it("marks previous steps done, current step active, future steps pending", () => {
    const running = task("EXECUTING");
    expect(stepState(running, 0)).toBe("done");
    expect(stepState(running, 2)).toBe("done");
    expect(stepState(running, 3)).toBe("current");
    expect(stepState(running, 4)).toBe("pending");
  });

  it("marks the failed step and completed runs", () => {
    const failed = task("FAILED", "RUN_EXECUTE");
    expect(stepState(failed, 3)).toBe("failed");
    expect(stepState(failed, 4)).toBe("pending");

    const done = task("COMPLETED");
    for (let index = 0; index < 6; index++) {
      expect(stepState(done, index)).toBe("done");
    }
  });

  it("splits logs by status transitions", () => {
    const events = [
      event(1, "status", { status: "QUEUED" }),
      event(2, "assistant_text", { text: "queued" }),
      event(3, "status", { status: "PLANNING" }),
      event(4, "tool_use", { name: "Read" }),
      event(5, "status", { status: "PLAN_REVIEW" }),
      event(6, "status", { status: "EXECUTING" }),
      event(7, "tool_use", { name: "Edit" }),
      event(8, "error", { message: "boom" }),
      event(9, "status", { status: "FAILED" }),
      event(10, "error", { message: "failed" }),
    ];

    expect(eventsForStep(events, 0).map((item) => item.id)).toEqual([1, 2]);
    expect(eventsForStep(events, 1).map((item) => item.id)).toEqual([3, 4]);
    expect(eventsForStep(events, 2).map((item) => item.id)).toEqual([5]);
    expect(eventsForStep(events, 3).map((item) => item.id)).toEqual([
      6, 7, 8, 9, 10,
    ]);
    expect(eventsForStep(events, 4)).toEqual([]);
    expect(eventsForStep(events, 5)).toEqual([]);
  });
});
