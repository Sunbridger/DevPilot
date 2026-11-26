export type TaskStatus =
  | "QUEUED"
  | "PREPARING"
  | "PLANNING"
  | "PLAN_REVIEW"
  | "EXECUTING"
  | "VERIFYING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type TaskStep =
  | "FETCH_ISSUE"
  | "RESOLVE_PROJECT"
  | "CREATE_WORKTREE"
  | "INSTALL_DEPS"
  | "RUN_PLAN"
  | "RUN_EXECUTE"
  | "BASELINE_TESTS"
  | "RUN_TESTS"
  | "VERIFY_TESTS"
  | "COLLECT_DIFF"
  | "WRITE_REPORT";

const TERMINAL = new Set<TaskStatus>(["COMPLETED", "FAILED", "CANCELLED"]);

export function isTerminal(status: TaskStatus): boolean {
  return TERMINAL.has(status);
}

/** 状态迁移表：唯一的合法性来源，任何地方不得绕过它改状态 */
export const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  QUEUED: ["PREPARING", "CANCELLED"],
  PREPARING: ["PLANNING", "FAILED", "CANCELLED"],
  PLANNING: ["PLAN_REVIEW", "FAILED", "CANCELLED"],
  PLAN_REVIEW: ["EXECUTING", "PLANNING", "FAILED", "CANCELLED"],
  EXECUTING: ["VERIFYING", "FAILED", "CANCELLED"],
  VERIFYING: ["COMPLETED", "EXECUTING", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
};
