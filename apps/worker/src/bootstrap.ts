import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { FixPlanSchema, runAgent } from "@devpilot/agent";
import { createTaskManager } from "@devpilot/core";
import type { TaskStatus } from "@devpilot/core";
import {
  ApprovalRepo,
  LogRepo,
  ProjectRepo,
  StepRepo,
  TaskRepo,
  openDb,
} from "@devpilot/db";
import type { DbHandle } from "@devpilot/db";
import {
  captureWorktreeTree,
  checkProjectHealth,
  collectPatch,
  createWorktree,
  inspectWorktree,
  registerProject,
} from "@devpilot/git";
import { encodeRpc, stageOf } from "@devpilot/shared";
import type { TaskEvent, TaskNotification } from "@devpilot/shared";
import { createRpcServer } from "./rpc.ts";

const SDK_VERSION = "0.3.332";
const dbPath =
  process.env.DEV_PILOT_DB_PATH ?? join(process.cwd(), "devpilot.db");
const worktreeRoot =
  process.env.DEV_PILOT_WORKTREE_ROOT ?? join(dirname(dbPath), "worktrees");
mkdirSync(dirname(dbPath), { recursive: true });

const ENV_FALLBACK = {
  baseUrl: process.env.ANTHROPIC_BASE_URL,
  token: process.env.ANTHROPIC_AUTH_TOKEN,
  model: process.env.ANTHROPIC_MODEL,
};

const handle = openDb(dbPath);
ensureDemoData(handle);
applyLlmSettings();

/** 本地设置的模型配置优先；留空回退到启动时的环境变量。 */
function applyLlmSettings(): void {
  const settings = readSettings();
  const setEnv = (key: string, value: string | undefined) => {
    if (value) process.env[key] = value;
    else delete process.env[key];
  };
  const value = (key: string, fallback: string | undefined) =>
    settings[key]?.trim() || fallback;

  setEnv("ANTHROPIC_BASE_URL", value("llm.base_url", ENV_FALLBACK.baseUrl));
  setEnv("ANTHROPIC_AUTH_TOKEN", value("llm.api_key", ENV_FALLBACK.token));
  setEnv("ANTHROPIC_MODEL", value("llm.model", ENV_FALLBACK.model));
}

function ensureDemoData(d: DbHandle): void {
  const projectCount = (
    d.sqlite.prepare("SELECT COUNT(*) AS n FROM projects").get() as { n: number }
  ).n;
  const issueCount = (
    d.sqlite.prepare("SELECT COUNT(*) AS n FROM issues").get() as { n: number }
  ).n;
  const seeded = getSetting(d, "demo_seeded") ?? "0";

  if (projectCount > 0 || issueCount > 0) {
    if (seeded !== "1") setSetting(d, "demo_seeded", "1");
    return;
  }
  // 只有从未种过示例（"0"）才自动种入；用户移除后写入 "removed"，不再打扰。
  if (seeded !== "0") return;

  const { repo, commands } = ensureDemoRepo();

  const now = Date.now();
  const insert = d.sqlite.transaction(() => {
    d.sqlite
      .prepare(
        `INSERT INTO projects (id, name, path, default_branch, commands, created_at, updated_at)
         VALUES ('p1', '管理后台', ?, 'main', ?, ?, ?)`,
      )
      .run(repo, JSON.stringify(commands), now, now);

    d.sqlite
      .prepare(
        `INSERT INTO connectors (id, type, name, config_enc, created_at)
         VALUES ('c1', 'sentry', 'Sentry', x'00', ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .run(now);

    const issues: Array<[string, string, string, string]> = [
      [
        "demo-1",
        "TypeError: Cannot read properties of null (reading 'id')",
        "userId() dereferences session.user without checking it. Legacy sessions have no user object.",
        "high",
      ],
      [
        "demo-2",
        "Orders list renders empty after filter reset",
        "Filter state resets to undefined instead of the default value.",
        "medium",
      ],
      [
        "demo-3",
        "Payment webhook crashes on retry",
        "Retry path dereferences the original event instead of the snapshot.",
        "critical",
      ],
    ];

    const insertIssue = d.sqlite.prepare(
      `INSERT INTO issues
         (id, connector_id, external_id, title, description_md, severity, source_status,
          local_status, source_url, stack_trace, raw, content_hash, occurrence_count,
          first_seen_at, last_seen_at, created_at, updated_at, issue_number)
       VALUES (?, 'c1', ?, ?, ?, ?, 'open', 'unassigned', ?, '[]', '{}', ?, 42, ?, ?, ?, ?, ?)`,
    );
    const bind = d.sqlite.prepare(
      `INSERT INTO issue_project_bindings (issue_id, project_id, source, locked, created_at)
       VALUES (?, 'p1', 'manual', 1, ?)`,
    );
    issues.forEach(([id, title, description, severity], index) => {
      insertIssue.run(
        id,
        id,
        title,
        description,
        severity,
        `https://sentry.io/demo/${index + 1}`,
        `h${index + 1}`,
        now,
        now,
        now,
        now,
        index + 1,
      );
      bind.run(id, now);
    });
  });
  insert();
  setSetting(d, "demo_seeded", "1");
}

function ensureDemoRepo(): {
  repo: string;
  commands: Record<string, string[]>;
} {
  const repo = join(dirname(dbPath), "demo-repo");
  if (!existsSync(join(repo, ".git"))) {
    mkdirSync(repo, { recursive: true });
    const git = (args: string[]) =>
      execFileSync("git", ["-c", "commit.gpgsign=false", ...args], {
        cwd: repo,
        stdio: "ignore",
      });
    git(["init", "-q", "-b", "main"]);
    git(["config", "user.email", "demo@devpilot.local"]);
    git(["config", "user.name", "DevPilot Demo"]);
    writeFileSync(join(repo, "README.md"), "# DevPilot demo repo\n");
    writeFileSync(
      join(repo, "app.js"),
      "export function userId(session) {\n  return session.user.id;\n}\n",
    );
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "init"]);
  }
  return {
    repo,
    commands: { baseline: ["true"], test: ["true"], lint: ["true"] },
  };
}

function getSetting(d: DbHandle, key: string): string | null {
  const row = d.sqlite
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

function setSetting(d: DbHandle, key: string, value: string): void {
  d.sqlite
    .prepare(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value);
}

function readSettings(): Record<string, string> {
  const rows = handle.sqlite
    .prepare("SELECT key, value FROM app_settings")
    .all() as Array<{ key: string; value: string }>;
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

const logs = new LogRepo(handle);
const projectRepo = new ProjectRepo(handle);
const tasks = new TaskRepo(handle);
const steps = new StepRepo(handle);
const approvals = new ApprovalRepo(handle);

const emit = (event: unknown): void => {
  process.stdout.write(encodeRpc({ kind: "event", event }) + "\n");
};

const logging = {
  append: async (taskId: string, kind: string, payload: unknown, now = Date.now()) => {
    const id = await logs.append(taskId, kind, payload, now);
    const event: TaskEvent = {
      id,
      taskId,
      ts: now,
      kind,
      level: "info",
      payload: payload === undefined ? null : JSON.stringify(payload),
    };
    emit({ type: "task_event", taskId, event });

    if (
      kind === "status" &&
      payload &&
      typeof payload === "object" &&
      "status" in payload
    ) {
      const row = handle.sqlite
        .prepare("SELECT issue_id FROM agent_tasks WHERE id = ?")
        .get(taskId) as { issue_id: string } | undefined;
      if (row) {
        emit({
          type: "task_changed",
          taskId,
          issueId: row.issue_id,
          status: String((payload as { status: unknown }).status),
        });
      }
    }
    return id;
  },
};

function runProjectCommand(
  name: string,
  ctx: { taskId: string; cwd: string },
): Promise<{ exitCode: number; output: string }> {
  const row = handle.sqlite
    .prepare(
      `SELECT p.commands FROM agent_tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?`,
    )
    .get(ctx.taskId) as { commands?: string } | undefined;

  let argv: string[] | undefined;
  try {
    argv = JSON.parse(row?.commands ?? "{}")[name];
  } catch {
    argv = undefined;
  }
  if (!argv || argv.length === 0) {
    return Promise.resolve({
      exitCode: 1,
      output: `(no ${name} command configured for this project)`,
    });
  }

  return new Promise((resolve) => {
    execFile(
      argv[0],
      argv.slice(1),
      { cwd: ctx.cwd, timeout: 120_000 },
      (err, stdout, stderr) => {
        const exitCode = err ? Number((err as { code?: number }).code ?? 1) : 0;
        resolve({ exitCode, output: `${stdout}${stderr}` });
      },
    );
  });
}

const manager = createTaskManager({
  tasks,
  steps,
  approvals,
  logs: logging,
  notifier: {
    notify: async (input: TaskNotification) => {
      emit({ type: "task_notification", notification: input });
    },
  },
  projects: {
    get: async (id) => {
      const row = handle.sqlite
        .prepare(
          `SELECT id, path, default_branch, allow_bash, allow_network, use_worktree
             FROM projects WHERE id = ?`,
        )
        .get(id) as
        | {
            id: string;
            path: string;
            default_branch: string;
            allow_bash: number;
            allow_network: number;
            use_worktree: number;
          }
        | undefined;
      return row
        ? {
            id: row.id,
            path: row.path,
            defaultBranch: row.default_branch,
            allowBash: Boolean(row.allow_bash),
            allowNetwork: Boolean(row.allow_network),
            useWorktree: Boolean(row.use_worktree),
          }
        : null;
    },
  },
  issues: {
    get: async (id) => {
      const row = handle.sqlite
        .prepare(
          "SELECT id, title, description_md, issue_number FROM issues WHERE id = ?",
        )
        .get(id) as
        | { id: string; title: string; description_md: string; issue_number: number | null }
        | undefined;
      return row
        ? {
            id: row.id,
            title: row.title,
            descriptionMd: row.description_md,
            identifier: row.issue_number ? `DEV-${row.issue_number}` : undefined,
          }
        : null;
    },
  },
  git: { inspectWorktree, createWorktree, captureWorktreeTree, collectPatch },
  agent: {
    runAgent: async (req, onEvent) => {
      // SDK 已打进 worker bundle，原生二进制路径必须显式给出
      const claudeBin = join(
        process.resourcesPath ?? "",
        "app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude",
      );
      const executablePath =
        process.env.DEV_PILOT_CLAUDE_BIN ??
        (existsSync(claudeBin) ? claudeBin : undefined);
      const request = req as Record<string, unknown>;
      const result = await runAgent(
        { ...request, executablePath } as never,
        onEvent as never,
      );
      if (result.claudeCodeVersion) {
        setSetting(handle, "claude_cli_version", result.claudeCodeVersion);
      }
      return result;
    },
  },
  commands: { run: runProjectCommand },
  now: () => Date.now(),
  newId: () => randomUUID(),
  workerId: "local-worker",
  worktreeRoot,
  fixPlanSchema: FixPlanSchema,
  heartbeatMs: 15_000,
});

let busy = false;
async function tick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const rows = handle.sqlite
      .prepare(
        `SELECT id FROM agent_tasks
          WHERE status IN ('QUEUED','PREPARING','PLANNING','EXECUTING','VERIFYING')
          ORDER BY updated_at LIMIT 2`,
      )
      .all() as Array<{ id: string }>;
    for (const row of rows) {
      await manager.runOnce(row.id);
    }
  } catch (err) {
    process.stderr.write(`TICK_FAILED ${String(err)}\n`);
  } finally {
    busy = false;
  }
}

setInterval(() => void tick(), 2_000);
void tick();

interface IssueRow {
  [key: string]: unknown;
}

const issueQuery = `
  SELECT i.id, i.issue_number, i.title, i.description_md, i.severity,
         i.source_status, i.local_status, i.source_url, i.stack_trace,
         i.occurrence_count, i.first_seen_at, i.last_seen_at,
         i.created_at, i.updated_at,
         c.type AS source,
         b.project_id AS project_id, p.name AS project_name,
         t.id AS task_id, t.status AS task_status, t.step AS task_step,
         t.attempt AS task_attempt, t.cost_usd AS task_cost,
         t.updated_at AS task_updated_at, t.cancel_requested_at,
         (SELECT t2.status FROM agent_tasks t2
           WHERE t2.issue_id = i.id
           ORDER BY t2.created_at DESC, t2.id DESC LIMIT 1) AS latest_task_status,
         (SELECT t2.id FROM agent_tasks t2
           WHERE t2.issue_id = i.id
           ORDER BY t2.created_at DESC, t2.id DESC LIMIT 1) AS latest_task_id
    FROM issues i
    JOIN connectors c ON c.id = i.connector_id
    LEFT JOIN issue_project_bindings b ON b.issue_id = i.id
    LEFT JOIN projects p ON p.id = b.project_id
    LEFT JOIN agent_tasks t ON t.id = (
      SELECT t3.id FROM agent_tasks t3
       WHERE t3.issue_id = i.id AND t3.status != 'CANCELLED'
       ORDER BY t3.created_at DESC, t3.id DESC LIMIT 1
    )
`;

function mapIssue(row: IssueRow) {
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
    occurrenceCount: Number(row.occurrence_count ?? 1),
    firstSeenAt: Number(row.first_seen_at),
    lastSeenAt: Number(row.last_seen_at),
    createdAt: Number(row.created_at),
    updatedAt: Math.max(
      Number(row.updated_at),
      row.task_updated_at ? Number(row.task_updated_at) : 0,
    ),
  };
}

function listIssues(args: {
  projectId?: string;
  status?: string;
  statuses?: string[];
  severity?: string;
  q?: string;
  limit?: number;
}) {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (args.projectId) {
    clauses.push("b.project_id = ?");
    params.push(args.projectId);
  }
  if (args.severity) {
    clauses.push("i.severity = ?");
    params.push(args.severity);
  }
  if (args.q?.trim()) {
    clauses.push(
      "(i.title LIKE ? OR ('DEV-' || i.issue_number) LIKE ? OR i.description_md LIKE ?)",
    );
    const q = `%${args.q.trim()}%`;
    params.push(q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = handle.sqlite
    .prepare(
      `${issueQuery}
        ${where}
        ORDER BY COALESCE(t.updated_at, i.updated_at) DESC
        LIMIT 500`,
    )
    .all(...params) as IssueRow[];

  let issues = rows.map(mapIssue);
  if (args.status) {
    const status = args.status;
    issues = issues.filter(
      (issue) => issue.stage === status || issue.taskStatus === status,
    );
  }
  if (args.statuses?.length) {
    const statuses = new Set(args.statuses);
    issues = issues.filter(
      (issue) =>
        statuses.has(issue.stage) ||
        (issue.taskStatus ? statuses.has(issue.taskStatus) : false),
    );
  }
  return issues.slice(0, args.limit ?? 200);
}

function issueById(issueId: string) {
  const row = handle.sqlite
    .prepare(`${issueQuery} WHERE i.id = ?`)
    .get(issueId) as IssueRow | undefined;
  return row ? mapIssue(row) : null;
}

function taskSummary(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    issueId: String(row.issue_id),
    projectId: String(row.project_id),
    status: String(row.status) as TaskStatus,
    step: row.step ? String(row.step) : null,
    attempt: Number(row.attempt ?? 0),
    maxAttempts: Number(row.max_attempts ?? 2),
    costUsd: Number(row.cost_usd ?? 0),
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    cancelRequested: Boolean(row.cancel_requested_at),
    createdAt: Number(row.created_at),
    startedAt: row.started_at ? Number(row.started_at) : null,
    finishedAt: row.finished_at ? Number(row.finished_at) : null,
    updatedAt: Number(row.updated_at),
    issueIdentifier: row.issue_number ? `DEV-${row.issue_number}` : null,
    issueTitle: row.issue_title ? String(row.issue_title) : null,
    severity: row.severity ? String(row.severity) : null,
    projectName: row.project_name ? String(row.project_name) : null,
  };
}

function getIssue(issueId: string) {
  const issue = issueById(issueId);
  if (!issue) throw new Error("ISSUE_NOT_FOUND");
  const rows = handle.sqlite
    .prepare(
      `SELECT t.*, i.issue_number, i.title AS issue_title, i.severity,
              p.name AS project_name
         FROM agent_tasks t
         JOIN issues i ON i.id = t.issue_id
         LEFT JOIN projects p ON p.id = t.project_id
        WHERE t.issue_id = ?
        ORDER BY t.created_at DESC, t.id DESC`,
    )
    .all(issueId) as Array<Record<string, unknown>>;
  return { ...issue, tasks: rows.map(taskSummary) };
}

function listTasks(args: { issueId?: string; limit?: number }) {
  const rows = handle.sqlite
    .prepare(
      `SELECT t.*, i.issue_number, i.title AS issue_title, i.severity,
              p.name AS project_name
         FROM agent_tasks t
         JOIN issues i ON i.id = t.issue_id
         LEFT JOIN projects p ON p.id = t.project_id
        WHERE (? IS NULL OR t.issue_id = ?)
        ORDER BY t.updated_at DESC
        LIMIT ?`,
    )
    .all(args.issueId ?? null, args.issueId ?? null, args.limit ?? 200) as Array<
    Record<string, unknown>
  >;
  return rows.map(taskSummary);
}

function parseStepOutput(
  taskId: string,
  step: string,
): Record<string, unknown> | null {
  const row = handle.sqlite
    .prepare(
      `SELECT output FROM task_step_runs
        WHERE task_id = ? AND step = ? AND status = 'done'
        ORDER BY attempt DESC, finished_at DESC LIMIT 1`,
    )
    .get(taskId, step) as { output: string } | undefined;
  if (!row?.output) return null;
  try {
    return JSON.parse(row.output) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function getTask(taskId: string) {
  const row = handle.sqlite
    .prepare(
      `SELECT t.*, i.issue_number, i.title AS issue_title, i.severity,
              i.source_url, c.type AS source, p.name AS project_name
         FROM agent_tasks t
         JOIN issues i ON i.id = t.issue_id
         JOIN connectors c ON c.id = i.connector_id
         LEFT JOIN projects p ON p.id = t.project_id
        WHERE t.id = ?`,
    )
    .get(taskId) as Record<string, unknown> | undefined;
  if (!row) throw new Error("TASK_NOT_FOUND");

  const approval = handle.sqlite
    .prepare("SELECT id FROM approvals WHERE task_id = ? AND status = 'pending' LIMIT 1")
    .get(taskId) as { id: string } | undefined;

  const diffRow = parseStepOutput(taskId, "COLLECT_DIFF");
  const baseline = parseStepOutput(taskId, "BASELINE_TESTS");
  const verify = parseStepOutput(taskId, "VERIFY_TESTS");

  return {
    ...taskSummary(row),
    plan: row.plan_json ? JSON.parse(String(row.plan_json)) : null,
    approvalId: approval?.id ?? null,
    diff: typeof diffRow?.patch === "string" ? diffRow.patch : null,
    diffStat: typeof diffRow?.stat === "string" ? diffRow.stat : null,
    baseline: baseline
      ? {
          exitCode: Number(baseline.exitCode ?? 0),
          output: String(baseline.output ?? ""),
          durationMs: Number(baseline.durationMs ?? 0),
        }
      : null,
    verify: verify
      ? {
          exitCode: Number(verify.exitCode ?? 0),
          output: String(verify.output ?? ""),
          durationMs: Number(verify.durationMs ?? 0),
        }
      : null,
    issue: {
      id: String(row.issue_id),
      identifier: `DEV-${row.issue_number ?? 0}`,
      title: String(row.issue_title),
      severity: String(row.severity),
      source: String(row.source),
      sourceUrl: row.source_url ? String(row.source_url) : null,
      projectName: row.project_name ? String(row.project_name) : null,
    },
  };
}

function listProjects() {
  const rows = handle.sqlite
    .prepare(
      `SELECT p.id, p.name, p.path, p.default_branch, p.enabled, p.commands,
              p.allow_bash, p.allow_network, p.use_worktree,
              (SELECT COUNT(*) FROM issue_project_bindings b
                WHERE b.project_id = p.id) AS issue_count
         FROM projects p ORDER BY p.name`,
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    path: String(row.path),
    defaultBranch: String(row.default_branch),
    enabled: Boolean(row.enabled),
    issueCount: Number(row.issue_count ?? 0),
    commands: row.commands ? String(row.commands) : "{}",
    allowBash: Boolean(row.allow_bash),
    allowNetwork: Boolean(row.allow_network),
    useWorktree: Boolean(row.use_worktree),
    demo: String(row.id) === "p1" && String(row.path).endsWith("demo-repo"),
  }));
}

function issueStats() {
  const issues = listIssues({ limit: 500 });
  const projects = listProjects();
  const counts: Record<string, number> = {
    todo: 0,
    plan_review: 0,
    executing: 0,
    verifying: 0,
    completed: 0,
    failed: 0,
  };
  let pendingReview = 0;
  let running = 0;
  for (const issue of issues) {
    counts[issue.stage] = (counts[issue.stage] ?? 0) + 1;
    if (issue.taskStatus === "PLAN_REVIEW") pendingReview += 1;
    if (
      issue.taskStatus === "PREPARING" ||
      issue.taskStatus === "PLANNING" ||
      issue.taskStatus === "EXECUTING" ||
      issue.taskStatus === "VERIFYING"
    ) {
      running += 1;
    }
  }
  return {
    total: issues.length,
    pendingReview,
    running,
    completed: counts.completed ?? 0,
    failed: counts.failed ?? 0,
    todo: counts.todo ?? 0,
    stages: counts,
    projects: projects.map((project) => {
      const items = issues.filter((issue) => issue.projectId === project.id);
      return {
        id: project.id,
        name: project.name,
        total: items.length,
        open: items.filter((issue) => issue.stage !== "completed").length,
      };
    }),
  };
}

function agentStatus() {
  const active = handle.sqlite
    .prepare(
      `SELECT t.*, i.issue_number, i.title AS issue_title, i.severity,
              p.name AS project_name
         FROM agent_tasks t
         JOIN issues i ON i.id = t.issue_id
         LEFT JOIN projects p ON p.id = t.project_id
        WHERE t.status IN ('QUEUED','PREPARING','PLANNING','EXECUTING','VERIFYING')
        ORDER BY t.updated_at DESC LIMIT 1`,
    )
    .get() as Record<string, unknown> | undefined;

  const recent = handle.sqlite
    .prepare(
      `SELECT t.*, i.issue_number, i.title AS issue_title, i.severity,
              p.name AS project_name
         FROM agent_tasks t
         JOIN issues i ON i.id = t.issue_id
         LEFT JOIN projects p ON p.id = t.project_id
        ORDER BY t.updated_at DESC LIMIT 12`,
    )
    .all() as Array<Record<string, unknown>>;

  const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const aggregate = handle.sqlite
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS ok,
              SUM(CASE WHEN status IN ('COMPLETED','FAILED') THEN 1 ELSE 0 END) AS finished,
              AVG(CASE WHEN finished_at IS NOT NULL AND started_at IS NOT NULL
                       THEN finished_at - started_at END) AS avg_ms,
              SUM(cost_usd) AS cost
         FROM agent_tasks WHERE created_at >= ?`,
    )
    .get(since) as {
    total: number;
    ok: number | null;
    finished: number | null;
    avg_ms: number | null;
    cost: number | null;
  };

  const baseUrl = process.env.ANTHROPIC_BASE_URL?.trim() ?? "";
  const customProvider = Boolean(
    baseUrl && !baseUrl.includes("api.anthropic.com"),
  );

  return {
    sdkVersion: SDK_VERSION,
    cliVersion: getSetting(handle, "claude_cli_version"),
    provider: customProvider ? "custom" : "anthropic",
    model:
      process.env.ANTHROPIC_MODEL ??
      process.env.ANTHROPIC_DEFAULT_SONNET_MODEL ??
      null,
    // SDK 的 total_cost_usd 按 Claude Code 内置价格估算；自定义端点（DeepSeek 等）不可靠。
    costReliable: !customProvider,
    activeTask: active ? taskSummary(active) : null,
    recentRuns: recent.map(taskSummary),
    last7d: {
      total: Number(aggregate.total ?? 0),
      succeeded: Number(aggregate.ok ?? 0),
      finished: Number(aggregate.finished ?? 0),
      avgMs: aggregate.avg_ms ? Number(aggregate.avg_ms) : null,
      costUsd: aggregate.cost ? Number(aggregate.cost) : 0,
    },
  };
}

function createIssue(args: {
  title: string;
  descriptionMd?: string;
  severity: string;
  projectId: string;
  sourceUrl?: string;
  stackTrace?: string;
}) {
  if (!args.projectId) throw new Error("PROJECT_REQUIRED");
  const project = handle.sqlite
    .prepare("SELECT id FROM projects WHERE id = ?")
    .get(args.projectId);
  if (!project) throw new Error("PROJECT_NOT_FOUND");
  const now = Date.now();
  const id = `iss_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

  const tx = handle.sqlite.transaction(() => {
    const next = (
      handle.sqlite
        .prepare("SELECT COALESCE(MAX(issue_number), 0) + 1 AS n FROM issues")
        .get() as { n: number }
    ).n;
    handle.sqlite
      .prepare(
        `INSERT INTO issues
           (id, connector_id, external_id, title, description_md, severity, source_status,
            local_status, source_url, stack_trace, raw, content_hash, occurrence_count,
            first_seen_at, last_seen_at, created_at, updated_at, issue_number)
         VALUES (?, 'manual', ?, ?, ?, ?, 'open', 'unassigned', ?, ?, '{}', ?, 1, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        id,
        args.title.trim(),
        args.descriptionMd ?? "",
        args.severity,
        args.sourceUrl ?? null,
        args.stackTrace ?? null,
        id,
        now,
        now,
        now,
        now,
        next,
      );
    handle.sqlite
      .prepare(
        `INSERT INTO issue_project_bindings (issue_id, project_id, source, locked, created_at)
         VALUES (?, ?, 'manual', 1, ?)`,
      )
      .run(id, args.projectId, now);
  });
  tx();
  return getIssue(id);
}

function updateIssue(args: {
  issueId: string;
  title?: string;
  descriptionMd?: string;
  severity?: string;
  projectId?: string | null;
  sourceUrl?: string | null;
  stackTrace?: string | null;
}) {
  const row = handle.sqlite
    .prepare("SELECT * FROM issues WHERE id = ?")
    .get(args.issueId) as Record<string, unknown> | undefined;
  if (!row) throw new Error("ISSUE_NOT_FOUND");
  if (args.projectId) {
    const project = handle.sqlite
      .prepare("SELECT id FROM projects WHERE id = ?")
      .get(args.projectId);
    if (!project) throw new Error("PROJECT_NOT_FOUND");
  }

  const now = Date.now();
  const tx = handle.sqlite.transaction(() => {
    handle.sqlite
      .prepare(
        `UPDATE issues
            SET title = ?, description_md = ?, severity = ?, source_url = ?,
                stack_trace = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        args.title ?? String(row.title),
        args.descriptionMd ?? String(row.description_md ?? ""),
        args.severity ?? String(row.severity),
        args.sourceUrl === undefined ? row.source_url : args.sourceUrl,
        args.stackTrace === undefined ? row.stack_trace : args.stackTrace,
        now,
        args.issueId,
      );

    if (args.projectId !== undefined) {
      handle.sqlite
        .prepare("DELETE FROM issue_project_bindings WHERE issue_id = ?")
        .run(args.issueId);
      if (args.projectId) {
        handle.sqlite
          .prepare(
            `INSERT INTO issue_project_bindings (issue_id, project_id, source, locked, created_at)
             VALUES (?, ?, 'manual', 1, ?)`,
          )
          .run(args.issueId, args.projectId, now);
      }
    }
  });
  tx();
  return getIssue(args.issueId);
}

function bindProject(issueId: string, projectId: string | null) {
  const tx = handle.sqlite.transaction(() => {
    handle.sqlite
      .prepare("DELETE FROM issue_project_bindings WHERE issue_id = ?")
      .run(issueId);
    if (projectId) {
      handle.sqlite
        .prepare(
          `INSERT INTO issue_project_bindings (issue_id, project_id, source, locked, created_at)
           VALUES (?, ?, 'manual', 1, ?)`,
        )
        .run(issueId, projectId, Date.now());
    }
  });
  tx();
  return getIssue(issueId);
}

function removeDemo() {
  const project = handle.sqlite
    .prepare("SELECT id, path FROM projects WHERE id = 'p1'")
    .get() as { id: string; path: string } | undefined;
  if (!project) return { removed: false };

  const taskRows = handle.sqlite
    .prepare("SELECT id FROM agent_tasks WHERE project_id = ?")
    .all(project.id) as Array<{ id: string }>;
  const issueRows = handle.sqlite
    .prepare("SELECT issue_id FROM issue_project_bindings WHERE project_id = ?")
    .all(project.id) as Array<{ issue_id: string }>;

  const tx = handle.sqlite.transaction(() => {
    handle.sqlite.prepare("DELETE FROM agent_tasks WHERE project_id = ?").run(project.id);
    for (const row of issueRows) {
      handle.sqlite.prepare("DELETE FROM issues WHERE id = ?").run(row.issue_id);
    }
    handle.sqlite
      .prepare("DELETE FROM issue_project_bindings WHERE project_id = ?")
      .run(project.id);
    handle.sqlite.prepare("DELETE FROM projects WHERE id = ?").run(project.id);
  });
  tx();

  for (const task of taskRows) {
    rmSync(join(worktreeRoot, task.id), { recursive: true, force: true });
  }
  if (basename(project.path) === "demo-repo") {
    rmSync(project.path, { recursive: true, force: true });
  }
  setSetting(handle, "demo_seeded", "removed");
  return { removed: true };
}

const server = createRpcServer(
  {
    ping: async () => ({ pong: true }),
    "issues.list": async (args) => listIssues((args ?? {}) as never),
    "issues.get": async (args) => getIssue((args as { issueId: string }).issueId),
    "issues.create": async (args) => createIssue(args as never),
    "issues.update": async (args) => updateIssue(args as never),
    "issues.delete": async (args) => {
      const { issueId } = args as { issueId: string };
      const count = (
        handle.sqlite
          .prepare("SELECT COUNT(*) AS n FROM agent_tasks WHERE issue_id = ?")
          .get(issueId) as { n: number }
      ).n;
      if (count > 0) throw new Error("ISSUE_HAS_TASKS");
      handle.sqlite
        .prepare("DELETE FROM issue_project_bindings WHERE issue_id = ?")
        .run(issueId);
      handle.sqlite.prepare("DELETE FROM issues WHERE id = ?").run(issueId);
      return { deleted: true };
    },
    "issues.bindProject": async (args) => {
      const { issueId, projectId } = args as {
        issueId: string;
        projectId: string | null;
      };
      return bindProject(issueId, projectId);
    },
    "issues.stats": async () => issueStats(),
    "tasks.list": async (args) => listTasks((args ?? {}) as never),
    "projects.list": async () => listProjects(),
    "projects.health": async (args) => {
      const { id } = args as { id: string };
      const row = handle.sqlite
        .prepare("SELECT path FROM projects WHERE id = ?")
        .get(id) as { path: string } | undefined;
      if (!row) throw new Error("PROJECT_NOT_FOUND");
      return checkProjectHealth({ path: row.path });
    },
    "projects.register": async (args) => {
      const {
        name,
        path,
        defaultBranch,
        commands,
        allowBash,
        allowNetwork,
        useWorktree,
      } = args as {
        name: string;
        path: string;
        defaultBranch?: string;
        commands?: Record<string, string[]>;
        allowBash?: boolean;
        allowNetwork?: boolean;
        useWorktree?: boolean;
      };
      await registerProject(
        {
          name,
          path,
          defaultBranch,
          commands,
          allowBash,
          allowNetwork,
          useWorktree,
        },
        {
          store: { insert: async (project) => projectRepo.insert(project) },
          reservedDir: worktreeRoot,
        },
      );
      return listProjects();
    },
    "projects.update": async (args) => {
      const {
        id,
        name,
        defaultBranch,
        enabled,
        commands,
        allowBash,
        allowNetwork,
        useWorktree,
      } = args as {
        id: string;
        name?: string;
        defaultBranch?: string;
        enabled?: boolean;
        commands?: Record<string, string[]>;
        allowBash?: boolean;
        allowNetwork?: boolean;
        useWorktree?: boolean;
      };
      handle.sqlite
        .prepare(
          `UPDATE projects
              SET name = COALESCE(?, name),
                  default_branch = COALESCE(?, default_branch),
                  enabled = COALESCE(?, enabled),
                  commands = COALESCE(?, commands),
                  allow_bash = COALESCE(?, allow_bash),
                  allow_network = COALESCE(?, allow_network),
                  use_worktree = COALESCE(?, use_worktree),
                  updated_at = ?
            WHERE id = ?`,
        )
        .run(
          name ?? null,
          defaultBranch ?? null,
          enabled === undefined ? null : enabled ? 1 : 0,
          commands === undefined ? null : JSON.stringify(commands),
          allowBash === undefined ? null : allowBash ? 1 : 0,
          allowNetwork === undefined ? null : allowNetwork ? 1 : 0,
          useWorktree === undefined ? null : useWorktree ? 1 : 0,
          Date.now(),
          id,
        );
      return listProjects();
    },
    "tasks.enqueue": async (args) => {
      const { issueId, projectId } = args as {
        issueId: string;
        projectId?: string;
      };
      const active = handle.sqlite
        .prepare(
          `SELECT id FROM agent_tasks
            WHERE issue_id = ? AND status NOT IN ('COMPLETED','FAILED','CANCELLED')
            ORDER BY created_at DESC LIMIT 1`,
        )
        .get(issueId) as { id: string } | undefined;
      if (active) return { id: active.id, existing: true };

      let resolved = projectId ?? null;
      if (!resolved) {
        const binding = handle.sqlite
          .prepare("SELECT project_id FROM issue_project_bindings WHERE issue_id = ?")
          .get(issueId) as { project_id: string } | undefined;
        resolved = binding?.project_id ?? null;
      }
      if (!resolved) throw new Error("PROJECT_UNBOUND");
      const enabled = handle.sqlite
        .prepare("SELECT enabled FROM projects WHERE id = ?")
        .get(resolved) as { enabled: number } | undefined;
      if (!enabled) throw new Error("PROJECT_NOT_FOUND");
      if (!enabled.enabled) throw new Error("PROJECT_DISABLED");

      const id = randomUUID();
      const now = Date.now();
      handle.sqlite
        .prepare(
          `INSERT INTO agent_tasks (id, issue_id, project_id, status, created_at, updated_at)
           VALUES (?, ?, ?, 'QUEUED', ?, ?)`,
        )
        .run(id, issueId, resolved, now, now);
      await logging.append(id, "status", { status: "QUEUED" }, now);
      void tick();
      return { id, existing: false };
    },
    "tasks.get": async (args) => getTask((args as { taskId: string }).taskId),
    "tasks.workspace": async (args) => {
      const { taskId } = args as { taskId: string };
      const row = handle.sqlite
        .prepare(
          `SELECT t.project_id, p.path, p.use_worktree
             FROM agent_tasks t JOIN projects p ON p.id = t.project_id
            WHERE t.id = ?`,
        )
        .get(taskId) as
        | { project_id: string; path: string; use_worktree: number }
        | undefined;
      if (!row) throw new Error("TASK_NOT_FOUND");
      return {
        path: row.use_worktree ? join(worktreeRoot, taskId) : row.path,
        useWorktree: Boolean(row.use_worktree),
      };
    },
    "tasks.cancel": async (args) => {
      const result = await manager.cancel((args as { taskId: string }).taskId);
      if (!result.ok) throw new Error(result.error);
      return true;
    },
    "events.since": async (args) => {
      const { taskId, sinceId } = args as { taskId: string; sinceId: number };
      return logs.since(taskId, sinceId, 500);
    },
    "tasks.approvePlan": async (args) => {
      const { taskId, approvalId } = args as { taskId: string; approvalId: string };
      const result = await manager.approvePlan(taskId, approvalId);
      if (!result.ok) throw new Error(result.error);
      void tick();
      return true;
    },
    "tasks.rejectPlan": async (args) => {
      const { taskId, approvalId, reason } = args as {
        taskId: string;
        approvalId: string;
        reason: string;
      };
      const result = await manager.rejectPlan(taskId, approvalId, reason);
      if (!result.ok) throw new Error(result.error);
      void tick();
      return true;
    },
    "settings.get": async () => readSettings(),
    "settings.update": async (args) => {
      const patch = (args as { patch: Record<string, string> }).patch ?? {};
      const tx = handle.sqlite.transaction(() => {
        for (const [key, value] of Object.entries(patch)) setSetting(handle, key, value);
      });
      tx();
      applyLlmSettings();
      return readSettings();
    },
    "agent.status": async () => agentStatus(),
    "demo.remove": async () => removeDemo(),
    "app.info": async () => ({
      dbPath,
      worktreeRoot,
      sdkVersion: SDK_VERSION,
    }),
  },
  (line) => process.stdout.write(line),
);

createInterface({ input: process.stdin }).on("line", (line) => {
  void server(line);
});

process.on("uncaughtException", (err) => {
  process.stderr.write(`WORKER_FATAL ${String(err)}\n`);
  process.exit(1);
});
