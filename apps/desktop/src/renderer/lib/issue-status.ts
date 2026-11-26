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
