import { describe, expect, it } from "vitest";
import type { TaskStatus } from "./types.ts";
import { issueStatusLabel, issueStatusStage } from "./issue-status.ts";

function status(
  taskStatus: TaskStatus | null,
  latestTaskStatus: TaskStatus | null = taskStatus,
  cancelRequested = false,
) {
  return { taskStatus, latestTaskStatus, cancelRequested };
}

describe("issue status label", () => {
  it("shows 待处理 when there is no task", () => {
    expect(issueStatusLabel(status(null))).toBe("待处理");
  });

  it.each([
    ["QUEUED", "排队中"],
    ["PREPARING", "准备工作区"],
    ["PLANNING", "生成方案"],
    ["PLAN_REVIEW", "等待审批"],
    ["EXECUTING", "修复中"],
    ["VERIFYING", "自测中"],
    ["COMPLETED", "已完成"],
    ["FAILED", "失败"],
  ] as Array<[TaskStatus, string]>)("shows %s as %s", (taskStatus, label) => {
    expect(issueStatusLabel(status(taskStatus))).toBe(label);
  });

  it("shows 已取消 for a cancelled latest task", () => {
    expect(issueStatusLabel(status(null, "CANCELLED"))).toBe("已取消");
  });

  it("prefers the latest task even when an older task completed", () => {
    expect(issueStatusLabel(status("COMPLETED", "CANCELLED"))).toBe("已取消");
  });

  it("shows 取消中 while cancellation is pending", () => {
    expect(issueStatusLabel(status("EXECUTING", "EXECUTING", true))).toBe("取消中");
  });

  it("maps task status to a stage for the icon", () => {
    expect(issueStatusStage(status("PLAN_REVIEW"))).toBe("plan_review");
    expect(issueStatusStage(status("EXECUTING"))).toBe("executing");
    expect(issueStatusStage(status("VERIFYING"))).toBe("verifying");
    expect(issueStatusStage(status("COMPLETED"))).toBe("completed");
    expect(issueStatusStage(status("FAILED"))).toBe("failed");
    expect(issueStatusStage(status(null, "CANCELLED"))).toBe("todo");
    expect(issueStatusStage(status(null))).toBe("todo");
  });
});
