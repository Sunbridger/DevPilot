import { stageOf } from "@devpilot/shared";
import type { IssueStage } from "@devpilot/shared";
import type { TaskStatus } from "./types.ts";
import { TASK_LABEL } from "./labels.ts";

export interface IssueStatusInput {
  taskStatus: TaskStatus | null;
  latestTaskStatus: TaskStatus | null;
  cancelRequested: boolean;
}

/** 最新任务优先；没有任务时为 null */
export function issueStatus(issue: IssueStatusInput): TaskStatus | null {
  return issue.latestTaskStatus ?? issue.taskStatus;
}

export function issueStatusLabel(issue: IssueStatusInput): string {
  if (issue.cancelRequested) return "取消中";
  const status = issueStatus(issue);
  return status ? TASK_LABEL[status] : "待处理";
}

export function issueStatusStage(issue: IssueStatusInput): IssueStage {
  return stageOf(issueStatus(issue));
}

export function isIssueCancelled(issue: IssueStatusInput): boolean {
  return issueStatus(issue) === "CANCELLED";
}

const ACTIVE_STATUSES = new Set<TaskStatus>([
  "QUEUED",
  "PREPARING",
  "PLANNING",
  "PLAN_REVIEW",
  "EXECUTING",
  "VERIFYING",
]);

export function isActiveTaskStatus(status: TaskStatus | null): boolean {
  return status !== null && ACTIVE_STATUSES.has(status);
}

const RUNNING_STATUSES = new Set<TaskStatus>([
  "PREPARING",
  "PLANNING",
  "EXECUTING",
  "VERIFYING",
]);

/** 真正在跑的子状态；等待审批/排队不转圈。 */
export function isRunningTaskStatus(status: TaskStatus | null): boolean {
  return status !== null && RUNNING_STATUSES.has(status);
}

/** 是否还有未结束的修复任务；决定问题能否删除。 */
export function hasActiveTask(issue: IssueStatusInput): boolean {
  return isActiveTaskStatus(issueStatus(issue));
}
