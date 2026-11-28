export const SEVERITY_RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export const CONFIDENCE_RANK: Record<string, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

export function severityMeets(severity: string, min: string): boolean {
  return (SEVERITY_RANK[severity] ?? 0) >= (SEVERITY_RANK[min] ?? 0);
}

/** 缺省 confidence 按 low 处理：不确定的方案不该自动执行。 */
export function meetsConfidence(
  confidence: string | undefined,
  min: string,
): boolean {
  const value = confidence && confidence in CONFIDENCE_RANK ? confidence : "low";
  return CONFIDENCE_RANK[value]! >= (CONFIDENCE_RANK[min] ?? 1);
}

/** 只有权限类阻断会随时间自动恢复；基线缺失需要上游数据变化。 */
export const BLOCK_RETRY_MS: Record<string, number> = {
  release_missing: 30 * 60_000,
  release_forbidden: 30 * 60_000,
};

export function blockExpired(
  reason: string | null,
  blockedAt: number | null,
  now: number,
): boolean {
  if (!reason || blockedAt === null) return false;
  const ttl = BLOCK_RETRY_MS[reason];
  return ttl !== undefined && now - blockedAt >= ttl;
}

export interface AutofixProjectRow {
  id: string;
  enabled: boolean;
  autoFix: boolean;
  enabledAt: number | null;
  minSeverity: string;
  maxQueued: number;
  dailyBudgetCny: number;
}

export interface AutofixIssueRow {
  id: string;
  projectId: string;
  severity: string;
  sourceStatus: string;
  releaseVersion: string | null;
  releaseCommit: string | null;
  lastSeenAt: number;
  hasAnyTask: boolean;
  blocked: string | null;
}

export type AutofixSkipReason =
  | "disabled"
  | "not_open"
  | "has_task"
  | "blocked"
  | "before_enabled"
  | "severity"
  | "queue_full"
  | "budget";

export interface AutofixContext {
  queued: number;
  spentTodayCny: number;
}

export type AutofixDecision =
  | { enqueue: true }
  | { enqueue: false; reason: AutofixSkipReason };

/** 判定顺序固定：先排除永久性原因，再看项目级限额。 */
export function autofixDecision(
  issue: AutofixIssueRow,
  project: AutofixProjectRow,
  ctx: AutofixContext,
): AutofixDecision {
  if (!project.enabled || !project.autoFix) return { enqueue: false, reason: "disabled" };
  if (issue.sourceStatus !== "open") return { enqueue: false, reason: "not_open" };
  if (issue.hasAnyTask) return { enqueue: false, reason: "has_task" };
  if (issue.blocked) return { enqueue: false, reason: "blocked" };
  if (project.enabledAt !== null && issue.lastSeenAt < project.enabledAt) {
    return { enqueue: false, reason: "before_enabled" };
  }
  if (!severityMeets(issue.severity, project.minSeverity)) {
    return { enqueue: false, reason: "severity" };
  }
  if (ctx.queued >= project.maxQueued) return { enqueue: false, reason: "queue_full" };
  if (project.dailyBudgetCny > 0 && ctx.spentTodayCny >= project.dailyBudgetCny) {
    return { enqueue: false, reason: "budget" };
  }
  return { enqueue: true };
}
