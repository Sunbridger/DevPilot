import type { TaskEvent, TaskStatus, TaskSummary } from "../../lib/types.ts";
import { FLOW_STEPS } from "../../lib/labels.ts";

export type RunStepState = "done" | "current" | "failed" | "cancelled" | "pending";

export const RUN_STEP_COUNT = FLOW_STEPS.length;

const STATUS_STEP: Record<TaskStatus, number> = {
  QUEUED: 0,
  PREPARING: 0,
  PLANNING: 1,
  PLAN_REVIEW: 2,
  EXECUTING: 3,
  VERIFYING: 4,
  COMPLETED: 5,
  FAILED: 5,
  CANCELLED: 5,
};

export function stepIndexForStatus(
  status: TaskStatus | null | undefined,
): number {
  return status ? (STATUS_STEP[status] ?? 0) : 0;
}

export function failedStepIndex(step: string | null): number {
  switch (step) {
    case "FETCH_ISSUE":
    case "RESOLVE_PROJECT":
    case "CREATE_WORKTREE":
    case "INSTALL_DEPS":
      return 0;
    case "RUN_PLAN":
      return 1;
    case "BASELINE_TESTS":
    case "RUN_TESTS":
    case "RUN_EXECUTE":
      return 3;
    case "VERIFY_TESTS":
      return 4;
    case "COLLECT_DIFF":
    case "WRITE_REPORT":
      return 5;
    default:
      return 3;
  }
}

const TERMINAL_STATUSES = new Set<TaskStatus>([
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);

function lastActiveStatus(events: TaskEvent[]): TaskStatus | null {
  for (let index = events.length - 1; index >= 0; index--) {
    const status = statusOf(events[index]!);
    if (status && !TERMINAL_STATUSES.has(status)) return status;
  }
  return null;
}

export function currentStepIndex(
  task: Pick<TaskSummary, "status" | "step">,
  events: TaskEvent[] = [],
): number {
  if (task.status === "FAILED") {
    if (task.step) return failedStepIndex(task.step);
    const last = lastActiveStatus(events);
    return last ? stepIndexForStatus(last) : failedStepIndex(null);
  }
  return stepIndexForStatus(task.status);
}

export function stepState(
  task: Pick<TaskSummary, "status" | "step">,
  index: number,
  events: TaskEvent[] = [],
): RunStepState {
  const current = currentStepIndex(task, events);
  if (task.status === "COMPLETED") return "done";
  if (task.status === "FAILED" && index === current) return "failed";
  if (task.status === "CANCELLED" && index === current) return "cancelled";
  if (index < current) return "done";
  if (index === current) return "current";
  return "pending";
}

export function stepStateLabel(state: RunStepState): string {
  switch (state) {
    case "done":
      return "已完成";
    case "current":
      return "进行中";
    case "failed":
      return "失败";
    case "cancelled":
      return "已取消";
    case "pending":
      return "未开始";
  }
}

function statusOf(event: TaskEvent): TaskStatus | null {
  if (event.kind !== "status" || !event.payload) return null;
  try {
    const payload = JSON.parse(event.payload) as { status?: unknown };
    return typeof payload.status === "string"
      ? (payload.status as TaskStatus)
      : null;
  } catch {
    return null;
  }
}

/**
 * 用状态事件切分日志区间：进入某一步后的日志属于该步，
 * 直到下一个切换到其他步骤的状态事件。
 * 失败/取消发生在哪个步骤，错误日志就留在哪一步。
 */
export function eventsForStep(events: TaskEvent[], step: number): TaskEvent[] {
  if (step < 0 || step >= RUN_STEP_COUNT || events.length === 0) return [];

  const ranges: Array<[number, number, number]> = [];
  let segment = 0;
  let start = 0;

  for (let index = 0; index < events.length; index++) {
    const status = statusOf(events[index]!);
    if (!status) continue;
    // 失败/取消的终态事件与后续错误日志留在失败的那一步，便于直接定位原因。
    if (status === "FAILED" || status === "CANCELLED") continue;
    const next = STATUS_STEP[status] ?? segment;
    if (next !== segment) {
      ranges.push([segment, start, index]);
      segment = next;
      start = index;
    }
  }
  ranges.push([segment, start, events.length]);

  return ranges
    .filter(([rangeStep]) => rangeStep === step)
    .flatMap(([, rangeStart, rangeEnd]) => events.slice(rangeStart, rangeEnd));
}
