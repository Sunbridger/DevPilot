import type { TaskStatus } from "@devpilot/core";

/**
 * 看板与计数共用的派生阶段。
 * 规则只在 §10.6 一处定义，worker 查询与 renderer 展示都调用这里。
 */
export type IssueStage =
  | "todo"
  | "plan_review"
  | "executing"
  | "verifying"
  | "completed"
  | "failed";

export function stageOf(status: TaskStatus | null | undefined): IssueStage {
  switch (status) {
    case "PLANNING":
    case "PLAN_REVIEW":
      return "plan_review";
    case "EXECUTING":
      return "executing";
    case "VERIFYING":
      return "verifying";
    case "COMPLETED":
      return "completed";
    case "FAILED":
      return "failed";
    case null:
    case undefined:
    case "QUEUED":
    case "PREPARING":
    case "CANCELLED":
    default:
      return "todo";
  }
}

export const STAGE_ORDER: readonly IssueStage[] = [
  "todo",
  "plan_review",
  "executing",
  "verifying",
  "completed",
  "failed",
];

export function isRunning(status: TaskStatus): boolean {
  return (
    status === "PREPARING" ||
    status === "PLANNING" ||
    status === "EXECUTING" ||
    status === "VERIFYING"
  );
}

export function isTerminalStatus(status: TaskStatus): boolean {
  return status === "COMPLETED" || status === "FAILED" || status === "CANCELLED";
}
