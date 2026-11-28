import { SEVERITY_RANK, autofixDecision, blockExpired } from "@devpilot/core";
import type { AutofixProjectRow } from "@devpilot/core";
import type { DbHandle, IssueRepo, LogRepo, TaskRepo } from "@devpilot/db";
import { taskCostCny } from "@devpilot/shared";
import type { ReleaseResolver } from "./release-baseline.ts";

export type LatestReleaseResult =
  | { ok: true; version: string }
  | {
      ok: false;
      reason: "release_missing" | "release_forbidden" | "retry";
    };

export interface SweepDeps {
  db: DbHandle;
  issues: IssueRepo;
  tasks: TaskRepo;
  logs: LogRepo;
  resolver: ReleaseResolver;
  /** 当前配置的模型；DeepSeek 端点按事件 usage 估算成本 */
  model(): string | null;
  /** 候选问题没有 release_version 时，从 latest event 补一次 */
  latestRelease(issueId: string): Promise<LatestReleaseResult>;
  enqueue(input: {
    issueId: string;
    projectId: string;
    baseCommit: string;
  }): Promise<string>;
  notifyBlocked(
    projectId: string,
    count: number,
    reasons: Record<string, number>,
  ): void;
  now(): number;
}

interface ProjectRow extends AutofixProjectRow {
  path: string;
}

interface CandidateRow {
  id: string;
  connector_id: string;
  external_id: string;
  severity: string;
  source_status: string;
  release_version: string | null;
  release_commit: string | null;
  last_seen_at: number;
  has_any_task: number;
  autofix_blocked: string | null;
  autofix_blocked_at: number | null;
}

function dayStart(now: number): number {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start.getTime();
}

function spentTodayCny(deps: SweepDeps, projectId: string, since: number): number {
  let total = 0;
  const model = deps.model();
  for (const task of deps.tasks.listAutoCreatedSince(projectId, since)) {
    const events = deps.logs
      .listResultEvents(task.id)
      .map((event) => ({
        kind: "result",
        payload: event.payload,
        ts: event.ts,
      }));
    total += taskCostCny(events, model, task.costUsd);
  }
  return total;
}

function listProjects(deps: SweepDeps): ProjectRow[] {
  const rows = deps.db.sqlite
    .prepare(
      `SELECT id, path, enabled, auto_fix, auto_fix_enabled_at,
              auto_fix_min_severity, auto_fix_max_queued, auto_fix_daily_budget_cny
         FROM projects
        WHERE auto_fix = 1 AND enabled = 1 AND use_worktree = 1`,
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row.id),
    path: String(row.path),
    enabled: true,
    autoFix: true,
    enabledAt:
      row.auto_fix_enabled_at === null || row.auto_fix_enabled_at === undefined
        ? null
        : Number(row.auto_fix_enabled_at),
    minSeverity: String(row.auto_fix_min_severity),
    maxQueued: Number(row.auto_fix_max_queued),
    dailyBudgetCny: Number(row.auto_fix_daily_budget_cny),
  }));
}

function listCandidates(deps: SweepDeps, projectId: string): CandidateRow[] {
  const rows = deps.db.sqlite
    .prepare(
      `SELECT i.id, i.connector_id, i.external_id, i.severity, i.source_status,
              i.release_version, i.release_commit, i.last_seen_at,
              i.autofix_blocked, i.autofix_blocked_at,
              EXISTS (SELECT 1 FROM agent_tasks t WHERE t.issue_id = i.id) AS has_any_task
         FROM issues i
         JOIN issue_project_bindings b ON b.issue_id = i.id
        WHERE b.project_id = ?`,
    )
    .all(projectId) as Array<Record<string, unknown>>;

  return rows
    .map((row) => ({
      id: String(row.id),
      connector_id: String(row.connector_id),
      external_id: String(row.external_id),
      severity: String(row.severity),
      source_status: String(row.source_status),
      release_version: (row.release_version as string | null) ?? null,
      release_commit: (row.release_commit as string | null) ?? null,
      last_seen_at: Number(row.last_seen_at),
      has_any_task: Number(row.has_any_task),
      autofix_blocked: (row.autofix_blocked as string | null) ?? null,
      autofix_blocked_at:
        row.autofix_blocked_at === null || row.autofix_blocked_at === undefined
          ? null
          : Number(row.autofix_blocked_at),
    }))
    .sort(
      (a, b) =>
        (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) ||
        b.last_seen_at - a.last_seen_at,
    );
}

/**
 * 每轮 tick 的自动入队：先按纯函数判定候选，再解析 release commit。
 * 解析失败只写一次 blocked；瞬时错误留到下一轮，不产生噪音。
 */
export async function runAutofixSweep(
  deps: SweepDeps,
): Promise<{ enqueued: number; blocked: number }> {
  const now = deps.now();
  const since = dayStart(now);
  let enqueued = 0;
  let blocked = 0;

  for (const project of listProjects(deps)) {
    let queued = deps.tasks.countNonTerminal(project.id, "auto");
    const spent = spentTodayCny(deps, project.id, since);
    const reasons: Record<string, number> = {};
    let blockedHere = 0;

    for (const candidate of listCandidates(deps, project.id)) {
      // release_missing 可能因为之后的新事件带上了 release 而恢复
      const newOccurrence =
        candidate.autofix_blocked === "release_missing" &&
        candidate.autofix_blocked_at !== null &&
        candidate.last_seen_at > candidate.autofix_blocked_at;
      const expired =
        blockExpired(
          candidate.autofix_blocked,
          candidate.autofix_blocked_at,
          now,
        ) || newOccurrence;
      if (candidate.autofix_blocked && expired) {
        deps.issues.clearBlocked(candidate.id, now);
      }
      const stillBlocked =
        candidate.autofix_blocked && !expired
          ? candidate.autofix_blocked
          : null;

      const decision = autofixDecision(
        {
          id: candidate.id,
          projectId: project.id,
          severity: candidate.severity,
          sourceStatus: candidate.source_status,
          releaseVersion: candidate.release_version,
          releaseCommit: candidate.release_commit,
          lastSeenAt: candidate.last_seen_at,
          hasAnyTask: candidate.has_any_task === 1,
          blocked: stillBlocked,
        },
        project,
        { queued, spentTodayCny: spent },
      );
      if (!decision.enqueue) continue;

      let version = candidate.release_version;
      if (!version) {
        const fromEvent = await deps.latestRelease(candidate.id);
        if (!fromEvent.ok) {
          if (fromEvent.reason === "retry") continue;
          if (deps.issues.setBlocked(candidate.id, fromEvent.reason, now)) {
            blockedHere += 1;
            blocked += 1;
            reasons[fromEvent.reason] = (reasons[fromEvent.reason] ?? 0) + 1;
          }
          continue;
        }
        deps.issues.setRelease(
          candidate.connector_id,
          candidate.external_id,
          fromEvent.version,
          now,
        );
        version = fromEvent.version;
      }

      const resolved = await deps.resolver.resolve(
        project.id,
        project.path,
        version,
      );
      if (!resolved.ok) {
        if (resolved.reason === "retry") continue;
        if (deps.issues.setBlocked(candidate.id, resolved.reason, now)) {
          blockedHere += 1;
          blocked += 1;
          reasons[resolved.reason] = (reasons[resolved.reason] ?? 0) + 1;
        }
        continue;
      }

      deps.issues.setReleaseCommit(candidate.id, resolved.commit, now);
      await deps.enqueue({
        issueId: candidate.id,
        projectId: project.id,
        baseCommit: resolved.commit,
      });
      queued += 1;
      enqueued += 1;
    }

    if (blockedHere > 0) deps.notifyBlocked(project.id, blockedHere, reasons);
  }

  return { enqueued, blocked };
}
