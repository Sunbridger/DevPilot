import type { DbHandle } from "@devpilot/db";
import { LogRepo, TaskRepo } from "@devpilot/db";
import { taskCostCny } from "@devpilot/shared";

export interface ProjectUpdateArgs {
  id: string;
  name?: string;
  defaultBranch?: string;
  enabled?: boolean;
  commands?: Record<string, string[]>;
  allowBash?: boolean;
  allowNetwork?: boolean;
  useWorktree?: boolean;
  autoFix?: boolean;
  autoFixRequireApproval?: boolean;
  autoFixMinConfidence?: string;
  autoFixMinSeverity?: string;
  autoFixMaxQueued?: number;
  autoFixDailyBudgetCny?: number;
  autoSummary?: boolean;
}

export interface ProjectListRow {
  id: string;
  name: string;
  path: string;
  defaultBranch: string;
  enabled: boolean;
  commands: string;
  allowBash: boolean;
  allowNetwork: boolean;
  useWorktree: boolean;
  autoFix: boolean;
  autoFixRequireApproval: boolean;
  autoFixMinConfidence: string;
  autoFixMinSeverity: string;
  autoFixMaxQueued: number;
  autoFixDailyBudgetCny: number;
  autoFixEnabledAt: number | null;
  autoSummary: boolean;
  autoFixQueued: number;
  autoFixSpentTodayCny: number;
  dataSource: {
    enabled: boolean;
    lastSyncedAt: number | null;
    lastError: string | null;
    lastWarning: string | null;
  } | null;
  demo: boolean;
}

const TERMINAL = "('COMPLETED','FAILED','CANCELLED')";

function dayStart(now: number): number {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start.getTime();
}

function spentTodayCny(
  db: DbHandle,
  projectId: string,
  now: number,
  model: string | null,
): number {
  const tasks = new TaskRepo(db);
  const logs = new LogRepo(db);
  let total = 0;
  for (const task of tasks.listAutoCreatedSince(projectId, dayStart(now))) {
    const events = logs.listResultEvents(task.id).map((event) => ({
      kind: "result",
      payload: event.payload,
      ts: event.ts,
    }));
    total += taskCostCny(events, model, task.costUsd);
  }
  return total;
}

/**
 * 自动修复开启时强制 worktree；`auto_fix_enabled_at` 只在 0→1 时写入，
 * 关闭不清空（重新开启会刷新水位）。
 */
export function updateProject(
  db: DbHandle,
  args: ProjectUpdateArgs,
  now = Date.now(),
): void {
  const current = db.sqlite
    .prepare(
      "SELECT auto_fix, auto_fix_enabled_at FROM projects WHERE id = ?",
    )
    .get(args.id) as
    | { auto_fix: number; auto_fix_enabled_at: number | null }
    | undefined;
  if (!current) throw new Error("PROJECT_NOT_FOUND");

  const enabling = args.autoFix === true && current.auto_fix === 0;
  const enabledAt = enabling ? now : current.auto_fix_enabled_at;
  // 不依赖客户端是否回传 autoFix：库里已开启就继续强制 worktree
  const autoFixOn = args.autoFix ?? current.auto_fix === 1;
  const useWorktree = autoFixOn
    ? 1
    : args.useWorktree === undefined
      ? null
      : args.useWorktree
        ? 1
        : 0;

  db.sqlite
    .prepare(
      `UPDATE projects
          SET name = COALESCE(?, name),
              default_branch = COALESCE(?, default_branch),
              enabled = COALESCE(?, enabled),
              commands = COALESCE(?, commands),
              allow_bash = COALESCE(?, allow_bash),
              allow_network = COALESCE(?, allow_network),
              use_worktree = COALESCE(?, use_worktree),
              auto_fix = COALESCE(?, auto_fix),
              auto_fix_require_approval = COALESCE(?, auto_fix_require_approval),
              auto_fix_min_confidence = COALESCE(?, auto_fix_min_confidence),
              auto_fix_min_severity = COALESCE(?, auto_fix_min_severity),
              auto_fix_max_queued = COALESCE(?, auto_fix_max_queued),
              auto_fix_daily_budget_cny = COALESCE(?, auto_fix_daily_budget_cny),
              auto_fix_enabled_at = ?,
              auto_summary = COALESCE(?, auto_summary),
              updated_at = ?
        WHERE id = ?`,
    )
    .run(
      args.name ?? null,
      args.defaultBranch ?? null,
      args.enabled === undefined ? null : args.enabled ? 1 : 0,
      args.commands === undefined ? null : JSON.stringify(args.commands),
      args.allowBash === undefined ? null : args.allowBash ? 1 : 0,
      args.allowNetwork === undefined ? null : args.allowNetwork ? 1 : 0,
      useWorktree,
      args.autoFix === undefined ? null : args.autoFix ? 1 : 0,
      args.autoFixRequireApproval === undefined
        ? null
        : args.autoFixRequireApproval
          ? 1
          : 0,
      args.autoFixMinConfidence ?? null,
      args.autoFixMinSeverity ?? null,
      args.autoFixMaxQueued ?? null,
      args.autoFixDailyBudgetCny ?? null,
      enabledAt,
      args.autoSummary === undefined ? null : args.autoSummary ? 1 : 0,
      now,
      args.id,
    );
}

export function listProjects(
  db: DbHandle,
  now = Date.now(),
  model: string | null = null,
): ProjectListRow[] {
  const rows = db.sqlite
    .prepare(
      `SELECT p.id, p.name, p.path, p.default_branch, p.enabled, p.commands,
              p.allow_bash, p.allow_network, p.use_worktree,
              p.auto_fix, p.auto_fix_require_approval, p.auto_fix_min_confidence,
              p.auto_fix_min_severity, p.auto_fix_max_queued,
              p.auto_fix_daily_budget_cny, p.auto_fix_enabled_at, p.auto_summary,
              c.enabled AS ds_enabled, c.last_synced_at AS ds_last_synced_at,
              c.last_error AS ds_last_error, c.last_warning AS ds_last_warning
         FROM projects p
         LEFT JOIN connectors c ON c.project_id = p.id AND c.type = 'sentry'
         ORDER BY p.name`,
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((row) => {
    const id = String(row.id);
    const queued = db.sqlite
      .prepare(
        `SELECT COUNT(*) AS n FROM agent_tasks
          WHERE project_id = ? AND origin = 'auto' AND status NOT IN ${TERMINAL}`,
      )
      .get(id) as { n: number };

    return {
      id,
      name: String(row.name),
      path: String(row.path),
      defaultBranch: String(row.default_branch),
      enabled: Boolean(row.enabled),
      commands: row.commands ? String(row.commands) : "{}",
      allowBash: Boolean(row.allow_bash),
      allowNetwork: Boolean(row.allow_network),
      useWorktree: Boolean(row.use_worktree),
      autoFix: Boolean(row.auto_fix),
      autoFixRequireApproval: Boolean(row.auto_fix_require_approval),
      autoFixMinConfidence: String(row.auto_fix_min_confidence),
      autoFixMinSeverity: String(row.auto_fix_min_severity),
      autoFixMaxQueued: Number(row.auto_fix_max_queued),
      autoFixDailyBudgetCny: Number(row.auto_fix_daily_budget_cny),
      autoFixEnabledAt:
        row.auto_fix_enabled_at === null || row.auto_fix_enabled_at === undefined
          ? null
          : Number(row.auto_fix_enabled_at),
      autoSummary: Boolean(row.auto_summary),
      autoFixQueued: queued.n,
      autoFixSpentTodayCny: spentTodayCny(db, id, now, model),
      dataSource:
        row.ds_enabled === null || row.ds_enabled === undefined
          ? null
          : {
              enabled: Boolean(row.ds_enabled),
              lastSyncedAt: row.ds_last_synced_at
                ? Number(row.ds_last_synced_at)
                : null,
              lastError: row.ds_last_error ? String(row.ds_last_error) : null,
              lastWarning: row.ds_last_warning
                ? String(row.ds_last_warning)
                : null,
            },
      demo: id === "p1" && String(row.path).endsWith("demo-repo"),
    };
  });
}
