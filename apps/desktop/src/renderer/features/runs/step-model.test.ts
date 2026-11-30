import { describe, expect, it } from "vitest";
import type { TaskEvent, TaskStatus } from "../../lib/types.ts";
import {
  currentStepIndex,
  eventsForStep,
  showsFailure,
  stepElapsedMs,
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
    expect(currentStepIndex(task("PLAN_REVIEW"))).toBe(1);
    expect(currentStepIndex(task("EXECUTING"))).toBe(2);
    expect(currentStepIndex(task("VERIFYING"))).toBe(3);
    expect(currentStepIndex(task("COMPLETED"))).toBe(4);
  });

  it("attributes a failure to the step that failed", () => {
    expect(currentStepIndex(task("FAILED", "CREATE_WORKTREE"))).toBe(0);
    expect(currentStepIndex(task("FAILED", "RUN_PLAN"))).toBe(1);
    expect(currentStepIndex(task("FAILED", "RUN_EXECUTE"))).toBe(2);
    expect(currentStepIndex(task("FAILED", "VERIFY_TESTS"))).toBe(3);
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
    expect(stepState(running, 1)).toBe("done");
    expect(stepState(running, 2)).toBe("current");
    expect(stepState(running, 3)).toBe("pending");
  });

  it("marks the failed step and completed runs", () => {
    const failed = task("FAILED", "RUN_EXECUTE");
    expect(stepState(failed, 2)).toBe("failed");
    expect(stepState(failed, 3)).toBe("pending");

    const done = task("COMPLETED");
    for (let index = 0; index < 5; index++) {
      expect(stepState(done, index)).toBe("done");
    }
  });

  it("accumulates per-step elapsed time excluding approval wait", () => {
    const events = [
      event(1000, "status", { status: "QUEUED" }),
      event(2000, "status", { status: "PLANNING" }),
      event(7000, "status", { status: "PLAN_REVIEW" }),
      event(20000, "status", { status: "EXECUTING" }),
      event(26000, "status", { status: "VERIFYING" }),
      event(28000, "status", { status: "COMPLETED" }),
    ];

    const elapsed = stepElapsedMs(events, 30_000);
    expect(elapsed[0]).toBe(1000);
    expect(elapsed[1]).toBe(5000);
    expect(elapsed[2]).toBe(6000);
    expect(elapsed[3]).toBe(2000);
    expect(elapsed[4]).toBe(0);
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
    expect(eventsForStep(events, 1).map((item) => item.id)).toEqual([3, 4, 5]);
    expect(eventsForStep(events, 2).map((item) => item.id)).toEqual([
      6, 7, 8, 9, 10,
    ]);
    expect(eventsForStep(events, 3)).toEqual([]);
    expect(eventsForStep(events, 4)).toEqual([]);
  });
});

describe("failure visibility", () => {
  it("shows the failure notice when the failed step is not pinned", () => {
    expect(showsFailure("FAILED", null, 0)).toBe(true);
    expect(showsFailure("FAILED", null, 2)).toBe(true);
  });

  it("hides the notice when another step is pinned", () => {
    expect(showsFailure("FAILED", 2, 1)).toBe(false);
    expect(showsFailure("FAILED", 1, 1)).toBe(true);
  });

  it("never shows the notice for a successful run", () => {
    expect(showsFailure("COMPLETED", null, 4)).toBe(false);
  });
});
