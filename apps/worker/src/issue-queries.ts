import type { TaskStatus } from "@devpilot/core";
import { stageOf } from "@devpilot/shared";

export interface IssueRow {
  [key: string]: unknown;
}

/** issueQuery 里与自动修复相关的列；mapIssue 依赖它们始终存在。 */
export const ISSUE_AUTOFIX_COLUMNS =
  "i.release_version, i.release_commit, i.autofix_blocked";

export function mapIssue(row: IssueRow) {
  const taskStatus = (row.task_status as TaskStatus | null) ?? null;
  return {
    id: String(row.id),
    identifier: `DEV-${row.issue_number ?? 0}`,
    number: row.issue_number ? Number(row.issue_number) : 0,
    title: String(row.title),
    descriptionMd: String(row.description_md ?? ""),
    severity: String(row.severity),
    source: String(row.source),
    sourceStatus: String(row.source_status),
    status: String(row.local_status),
    sourceUrl: row.source_url ? String(row.source_url) : null,
    stackTrace: row.stack_trace ? String(row.stack_trace) : null,
    sourceProjectSlug: row.source_project_slug
      ? String(row.source_project_slug)
      : null,
    releaseVersion: row.release_version ? String(row.release_version) : null,
    releaseCommit: row.release_commit ? String(row.release_commit) : null,
    autofixBlocked: row.autofix_blocked ? String(row.autofix_blocked) : null,
    projectId: row.project_id ? String(row.project_id) : null,
    projectName: row.project_name ? String(row.project_name) : null,
    stage: stageOf(taskStatus),
    taskId: row.task_id ? String(row.task_id) : null,
    taskStatus,
    taskStep: row.task_step ? String(row.task_step) : null,
    attempt: row.task_attempt ? Number(row.task_attempt) : 0,
    costUsd: row.task_cost ? Number(row.task_cost) : 0,
    cancelRequested: Boolean(row.cancel_requested_at),
    latestTaskId: row.latest_task_id ? String(row.latest_task_id) : null,
    latestTaskStatus: row.latest_task_status
      ? (String(row.latest_task_status) as TaskStatus)
      : null,
    firstSeenAt: Number(row.first_seen_at),
    lastSeenAt: Number(row.last_seen_at),
    createdAt: Number(row.created_at),
    updatedAt: Math.max(
      Number(row.updated_at),
      row.task_updated_at ? Number(row.task_updated_at) : 0,
    ),
  };
}
