import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { FixPlanSchema, runAgent } from "@devpilot/agent";
import {
  SentryHttpClient,
  fingerprintFromEvent,
  nextDelay,
  normalizeSentryIssue,
  releaseFromEvent,
  stackFromEvent,
} from "@devpilot/connectors";
import { createTaskManager } from "@devpilot/core";
import type { TaskStatus } from "@devpilot/core";
import {
  ApprovalRepo,
  BindingRepo,
  ConnectorRepo,
  IssueRepo,
  LogRepo,
  MemoryCompactionJobRepo,
  PostmortemJobRepo,
  ProjectRepo,
  StepRepo,
  TaskRepo,
  openDb,
} from "@devpilot/db";
import { KnowledgeStore } from "@devpilot/knowledge";
import type { ConnectorRecord, DbHandle } from "@devpilot/db";
import {
  branchExists,
  captureWorktreeTree,
  checkProjectHealth,
  collectPatch,
  commitAll,
  createWorktree,
  currentBranch,
  deleteBranch,
  fetchCommit,
  gitExec,
  inspectWorktree,
  isDirty,
  listBranches,
  mergeBranch,
  registerProject,
  removeWorktree,
  resolveCommit,
} from "@devpilot/git";
import {
  SentryConfigSchema,
  deepSeekCostFromEvents,
  encodeRpc,
} from "@devpilot/shared";
import type { SentryConfig, TaskEvent, TaskNotification } from "@devpilot/shared";
import { runAutofixSweep } from "./autofix.ts";
import type { LatestReleaseResult } from "./autofix.ts";
import {
  createWorkerAgentRunner,
  resolveClaudeExecutable,
} from "./agent-runner.ts";
import { mapIssue } from "./issue-queries.ts";
import { createKnowledgeRpc } from "./knowledge-rpc.ts";
import { createMemoryConsolidationRunner } from "./memory-consolidation.ts";
import { createMemoryProjection } from "./memory-files.ts";
import { createMemoryRefresher } from "./memory-refresh.ts";
import { shouldConsolidate } from "./memory-trigger.ts";
import { createPostmortemRunner } from "./postmortems.ts";
import { listProjects as listProjectRows, updateProject } from "./projects-rpc.ts";
import { createReleaseResolver } from "./release-baseline.ts";
import { createRpcServer } from "./rpc.ts";
import { getMergeTargets, mergeTask } from "./task-merge.ts";
import type { TaskMergeDeps } from "./task-merge.ts";

const SDK_VERSION = "0.3.332";
const dbPath =
  process.env.DEV_PILOT_DB_PATH ?? join(process.cwd(), "devpilot.db");
const worktreeRoot =
  process.env.DEV_PILOT_WORKTREE_ROOT ?? join(dirname(dbPath), "worktrees");
const memoryRoot =
  process.env.DEV_PILOT_MEMORY_ROOT ?? join(dirname(dbPath), "memory");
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
        `INSERT INTO connectors (id, type, name, config_enc, enabled, created_at)
         VALUES ('c1', 'sentry', 'Sentry', x'00', 0, ?)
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
          local_status, source_url, stack_trace, raw, content_hash,
          first_seen_at, last_seen_at, created_at, updated_at, issue_number)
       VALUES (?, 'c1', ?, ?, ?, ?, 'open', 'unassigned', ?, '[]', '{}', ?, ?, ?, ?, ?, ?)`,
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
const issueRepo = new IssueRepo(handle);
const connectorRepo = new ConnectorRepo(handle);
const bindingRepo = new BindingRepo(handle);
migrateConnectorsToProjects();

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

const agentRunner = createWorkerAgentRunner({
  runAgent,
  executablePath: resolveClaudeExecutable(),
  onVersion: (version) => setSetting(handle, "claude_cli_version", version),
});

const knowledgeStore = new KnowledgeStore(handle);
const postmortemJobs = new PostmortemJobRepo(handle);
const memoryProjection = createMemoryProjection({
  root: memoryRoot,
  listMemory: async (projectId) =>
    knowledgeStore.listMemory(projectId).map((doc) => ({
      id: doc.id,
      kind: doc.kind === "topic" ? "topic" : "postmortem",
      title: doc.title,
      summary: doc.summary,
      tags: doc.tags,
      contentMd: doc.contentMd,
      pinned: doc.pinned,
    })),
});
const postmortemRunner = createPostmortemRunner({
  db: handle,
  jobs: postmortemJobs,
  knowledge: knowledgeStore,
  tasks,
  steps,
  approvals,
  runAgent: agentRunner,
  worktreeRoot,
  now: () => Date.now(),
  addCost: (taskId, costUsd) => {
    void tasks.addCost(taskId, costUsd);
  },
  log: async (taskId, kind, payload) => {
    await logging.append(taskId, kind, payload);
  },
  emit: (event) => emit(event),
});
const compactionJobs = new MemoryCompactionJobRepo(handle);
const consolidationRunner = createMemoryConsolidationRunner({
  db: handle,
  jobs: compactionJobs,
  knowledge: knowledgeStore,
  runAgent: agentRunner,
  now: () => Date.now(),
  emit: (event) => emit(event),
});

let compactionBusy = false;
async function compactionTick(): Promise<void> {
  if (compactionBusy) return;
  compactionBusy = true;
  try {
    await consolidationRunner.runOnce();
  } catch (err) {
    process.stderr.write(`COMPACTION_TICK_FAILED ${String(err)}\n`);
  } finally {
    compactionBusy = false;
  }
}
setInterval(() => void compactionTick(), 5_000);

function queueConsolidation(projectId: string): void {
  compactionJobs.enqueue(projectId);
  void compactionTick();
}

function maybeConsolidate(projectId: string): void {
  const job = compactionJobs.getForProject(projectId);
  const count = knowledgeStore.countUnmergedPostmortems(projectId);
  const fresh =
    job?.state === "done"
      ? knowledgeStore.countUnmergedPostmortemsSince(projectId, job.updatedAt)
      : 0;
  if (
    shouldConsolidate({
      count,
      fresh,
      lastState: job?.state ?? null,
    })
  ) {
    queueConsolidation(projectId);
  }
}

const memoryRefresher = createMemoryRefresher({
  materialize: (projectId) => memoryProjection.materialize(projectId),
  onError: (error) => {
    process.stderr.write(`MEMORY_REFRESH_FAILED ${String(error)}\n`);
  },
});
const knowledgeRpc = createKnowledgeRpc({
  db: handle,
  store: knowledgeStore,
  jobs: postmortemJobs,
  schedule: () => void postmortemTick(),
  refresh: (projectId) => memoryRefresher.schedule(projectId),
  consolidate: (projectId) => queueConsolidation(projectId),
  maybeConsolidate: (projectId) => maybeConsolidate(projectId),
  now: () => Date.now(),
});

let postmortemBusy = false;
async function postmortemTick(): Promise<void> {
  if (postmortemBusy) return;
  postmortemBusy = true;
  try {
    await postmortemRunner.runOnce();
  } catch (err) {
    process.stderr.write(`POSTMORTEM_TICK_FAILED ${String(err)}\n`);
  } finally {
    postmortemBusy = false;
  }
}
setInterval(() => void postmortemTick(), 5_000);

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
  postmortems: {
    enqueue: async (taskId) => {
      postmortemJobs.enqueue(taskId);
      void postmortemTick();
    },
  },
  memory: memoryProjection,
  projects: {
    get: async (id) => {
      const row = handle.sqlite
        .prepare(
          `SELECT id, path, default_branch, allow_bash, allow_network, use_worktree,
                  auto_fix, auto_fix_require_approval, auto_fix_min_confidence,
                  auto_summary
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
            auto_fix: number;
            auto_fix_require_approval: number;
            auto_fix_min_confidence: string;
            auto_summary: number;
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
            autoFix: Boolean(row.auto_fix),
            autoFixRequireApproval: Boolean(row.auto_fix_require_approval),
            autoFixMinConfidence: row.auto_fix_min_confidence,
            autoSummary: Boolean(row.auto_summary),
          }
        : null;
    },
  },
  issues: {
    get: async (id) => {
      const row = handle.sqlite
        .prepare(
          "SELECT id, title, description_md, issue_number, stack_trace FROM issues WHERE id = ?",
        )
        .get(id) as
        | {
            id: string;
            title: string;
            description_md: string;
            issue_number: number | null;
            stack_trace: string | null;
          }
        | undefined;
      return row
        ? {
            id: row.id,
            title: row.title,
            descriptionMd: row.description_md,
            identifier: row.issue_number ? `DEV-${row.issue_number}` : undefined,
            stackTrace: row.stack_trace,
          }
        : null;
    },
  },
  git: {
    inspectWorktree,
    createWorktree,
    captureWorktreeTree,
    collectPatch,
    commitAll,
  },
  agent: {
    runAgent: agentRunner,
  },
  commands: { run: runProjectCommand },
  now: () => Date.now(),
  newId: () => randomUUID(),
  workerId: "local-worker",
  worktreeRoot,
  fixPlanSchema: FixPlanSchema,
  heartbeatMs: 15_000,
});

function todayKey(now = Date.now()): string {
  const date = new Date(now);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function sentryClientForProject(projectId: string): SentryHttpClient | null {
  const record = connectorRepo.getByProject(projectId, "sentry");
  if (!record) return null;
  try {
    return makeSentryClient(readSentryConfig(record.config));
  } catch {
    return null;
  }
}

const releaseResolver = createReleaseResolver({
  fetchRelease: async (projectId, version) => {
    const client = sentryClientForProject(projectId);
    if (!client) throw Object.assign(new Error("NO_DATASOURCE"), { status: 404 });
    return client.fetchRelease(version);
  },
  resolveCommit,
  fetchCommit,
  now: () => Date.now(),
});

async function latestReleaseForIssue(
  issueId: string,
): Promise<LatestReleaseResult> {
  const row = handle.sqlite
    .prepare("SELECT connector_id, external_id FROM issues WHERE id = ?")
    .get(issueId) as
    | { connector_id: string; external_id: string }
    | undefined;
  if (!row) return { ok: false, reason: "release_missing" };
  const record = connectorRepo
    .list()
    .find((candidate) => candidate.id === row.connector_id);
  if (!record) return { ok: false, reason: "release_missing" };

  try {
    const client = makeSentryClient(readSentryConfig(record.config));
    const event = await client.fetchLatestEvent(row.external_id);
    if (!event) return { ok: false, reason: "release_missing" };
    const version = releaseFromEvent(event);
    return version
      ? { ok: true, version }
      : { ok: false, reason: "release_missing" };
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401 || status === 403) {
      return { ok: false, reason: "release_forbidden" };
    }
    if (status === 404) return { ok: false, reason: "release_missing" };
    return { ok: false, reason: "retry" };
  }
}

function notifyAutofixBlocked(
  projectId: string,
  count: number,
  reasons: Record<string, number>,
): void {
  emit({ type: "autofix_blocked", projectId, count, reasons });

  const key = `autofix_blocked_notified.${projectId}`;
  const today = todayKey();
  if (getSetting(handle, key) === today) return;
  setSetting(handle, key, today);

  const row = handle.sqlite
    .prepare("SELECT name FROM projects WHERE id = ?")
    .get(projectId) as { name: string } | undefined;
  emit({
    type: "task_notification",
    notification: {
      kind: "autofix_blocked",
      taskId: "",
      issueId: "",
      issueTitle: `${row?.name ?? "项目"}：${count} 个问题未自动修复`,
      projectId,
    },
  });
}

let busy = false;
async function tick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    try {
      await runAutofixSweep({
        db: handle,
        issues: issueRepo,
        tasks,
        logs,
        resolver: releaseResolver,
        model: () => process.env.ANTHROPIC_MODEL ?? null,
        latestRelease: latestReleaseForIssue,
        enqueue: async (input) =>
          (await manager.enqueue({ ...input, origin: "auto" })).id,
        notifyBlocked: notifyAutofixBlocked,
        now: () => Date.now(),
      });
    } catch (err) {
      process.stderr.write(`AUTOFIX_SWEEP_FAILED ${String(err)}\n`);
    }

    const rows = handle.sqlite
      .prepare(
        `SELECT id FROM agent_tasks
          WHERE status IN ('QUEUED','PREPARING','PLANNING','EXECUTING','VERIFYING')
          ORDER BY (origin = 'manual') DESC, updated_at LIMIT 2`,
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
         i.source_project_slug,
         i.release_version, i.release_commit, i.autofix_blocked,
         i.first_seen_at, i.last_seen_at,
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
    origin: row.origin ? String(row.origin) : "manual",
    baseCommit: row.base_commit ? String(row.base_commit) : null,
    mergedAt: row.merged_at ? Number(row.merged_at) : null,
    mergeCommit: row.merge_commit ? String(row.merge_commit) : null,
    mergedBranch: row.merged_branch ? String(row.merged_branch) : null,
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

  const planHistory = (
    handle.sqlite
      .prepare(
        `SELECT id, status, comment, requested_at, payload FROM approvals
          WHERE task_id = ? AND gate = 'plan'
          ORDER BY requested_at ASC`,
      )
      .all(taskId) as Array<Record<string, unknown>>
  ).map((row) => {
    let summary: string | null = null;
    try {
      const parsed = JSON.parse(String(row.payload ?? "{}")) as {
        summary?: unknown;
      };
      summary = typeof parsed.summary === "string" ? parsed.summary : null;
    } catch {
      /* 旧数据可能不是 JSON */
    }
    return {
      id: String(row.id),
      status: String(row.status),
      comment: row.comment ? String(row.comment) : null,
      requestedAt: Number(row.requested_at),
      summary,
    };
  });

  // 每个界面步骤的纯执行耗时（不含等待审批）：按 task_step_runs 归并。
  const STEP_INDEX: Record<string, number> = {
    FETCH_ISSUE: 0,
    RESOLVE_PROJECT: 0,
    CREATE_WORKTREE: 0,
    INSTALL_DEPS: 0,
    RUN_PLAN: 1,
    BASELINE_TESTS: 2,
    RUN_EXECUTE: 2,
    RUN_TESTS: 2,
    VERIFY_TESTS: 3,
    COLLECT_DIFF: 4,
    WRITE_REPORT: 4,
  };
  const stepTimings = Array.from({ length: 5 }, (_, index) => ({
    index,
    elapsedMs: 0,
    startedAt: null as number | null,
  }));
  const runRows = handle.sqlite
    .prepare(
      "SELECT step, started_at, finished_at FROM task_step_runs WHERE task_id = ?",
    )
    .all(taskId) as Array<{
    step: string;
    started_at: number;
    finished_at: number | null;
  }>;
  for (const run of runRows) {
    const index = STEP_INDEX[run.step];
    if (index === undefined) continue;
    const timing = stepTimings[index]!;
    if (run.finished_at === null) {
      timing.startedAt = Number(run.started_at);
    } else {
      timing.elapsedMs += Math.max(0, Number(run.finished_at) - Number(run.started_at));
    }
  }

  const diffRow = parseStepOutput(taskId, "COLLECT_DIFF");
  const baseline = parseStepOutput(taskId, "BASELINE_TESTS");
  const verify = parseStepOutput(taskId, "VERIFY_TESTS");

  return {
    ...taskSummary(row),
    plan: row.plan_json ? JSON.parse(String(row.plan_json)) : null,
    approvalId: approval?.id ?? null,
    planHistory,
    stepTimings,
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
  return listProjectRows(handle, Date.now(), process.env.ANTHROPIC_MODEL ?? null);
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
  const model =
    process.env.ANTHROPIC_MODEL ??
    process.env.ANTHROPIC_DEFAULT_SONNET_MODEL ??
    null;

  // 近 7 天的 token 用量与自定义端点成本估算（与详情页同一套定价规则）
  const resultRows = handle.sqlite
    .prepare(
      "SELECT ts, payload FROM task_logs WHERE kind = 'result' AND ts >= ?",
    )
    .all(since) as Array<{ ts: number; payload: string | null }>;
  const tokenNumber = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheCreationTokens = 0;
  for (const row of resultRows) {
    try {
      const payload = JSON.parse(String(row.payload ?? "{}")) as {
        usage?: Record<string, unknown>;
      };
      const usage = payload.usage;
      if (!usage) continue;
      inputTokens += tokenNumber(usage.inputTokens);
      outputTokens += tokenNumber(usage.outputTokens);
      cacheReadTokens += tokenNumber(usage.cacheReadTokens);
      cacheCreationTokens += tokenNumber(usage.cacheCreationTokens);
    } catch {
      /* 忽略无法解析的历史事件 */
    }
  }
  const estimatedCny = customProvider
    ? deepSeekCostFromEvents(
        resultRows.map((row) => ({
          kind: "result",
          payload: row.payload,
          ts: Number(row.ts),
        })),
        model,
      )
    : null;

  return {
    sdkVersion: SDK_VERSION,
    cliVersion: getSetting(handle, "claude_cli_version"),
    provider: customProvider ? "custom" : "anthropic",
    model,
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
      tokens: {
        input: inputTokens,
        output: outputTokens,
        cacheRead: cacheReadTokens,
        cacheCreation: cacheCreationTokens,
        total:
          inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens,
      },
      estimatedCny:
        estimatedCny && estimatedCny.events > 0 ? estimatedCny.cny : null,
    },
  };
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
      if (issueProjectLocked(args.issueId)) throw new Error("PROJECT_LOCKED");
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

/** 连接器已归属某个项目时，问题不再允许改绑到别的项目。 */
function issueProjectLocked(issueId: string): boolean {
  const row = handle.sqlite
    .prepare(
      `SELECT 1 AS hit FROM issues i
         JOIN connectors c ON c.id = i.connector_id
        WHERE i.id = ? AND c.project_id IS NOT NULL`,
    )
    .get(issueId);
  return Boolean(row);
}

function bindProject(issueId: string, projectId: string | null) {
  if (issueProjectLocked(issueId)) throw new Error("PROJECT_LOCKED");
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

// ---------------------------------------------------------------------------
// Connectors（Sentry）
// ---------------------------------------------------------------------------

function maskToken(token: string): string {
  if (!token) return "";
  if (token.length <= 12) return "••••";
  return `${token.slice(0, 8)}…${token.slice(-4)}`;
}

function readSentryConfig(
  raw: Record<string, unknown>,
  options: { requireProject?: boolean } = {},
): SentryConfig {
  const parsed = SentryConfigSchema.safeParse(raw);
  if (!parsed.success) throw new Error("INVALID_CONFIG");
  const config = parsed.data;
  if (!config.baseUrl || !config.orgSlug || !config.token) {
    throw new Error("INVALID_CONFIG");
  }
  if (options.requireProject !== false && !config.projectSlug) {
    throw new Error("PROJECT_SLUG_REQUIRED");
  }
  return config;
}

function dataSourceView(record: ConnectorRecord | null) {
  if (!record) return null;
  const config = (record.config ?? {}) as Record<string, unknown>;
  return {
    id: record.id,
    enabled: record.enabled,
    pollMs: record.pollMs,
    nextRunAt: record.nextRunAt,
    attempts: record.attempts,
    lastError: record.lastError,
    lastWarning: record.lastWarning,
    lastSyncedAt: record.lastSyncedAt,
    config: { ...config, token: maskToken(String(config.token ?? "")) },
  };
}

function getDataSource(projectId: string) {
  return dataSourceView(connectorRepo.getByProject(projectId, "sentry"));
}

/** 一次性把旧的「全局连接器 + projectMap」拆成每项目一条连接器。 */
function migrateConnectorsToProjects(): void {
  if (getSetting(handle, "connector_split_v1") === "1") return;

  const legacy = handle.sqlite
    .prepare(
      "SELECT id, name, config_enc, poll_ms FROM connectors WHERE project_id IS NULL AND type = 'sentry'",
    )
    .all() as Array<{
    id: string;
    name: string;
    config_enc: Buffer | null;
    poll_ms: number;
  }>;

  const tx = handle.sqlite.transaction(() => {
    for (const row of legacy) {
      let config: Record<string, unknown> = {};
      try {
        config = row.config_enc
          ? JSON.parse(Buffer.from(row.config_enc).toString("utf8"))
          : {};
      } catch {
        config = {};
      }

      const projectMap = config.projectMap;
      if (!projectMap || typeof projectMap !== "object") {
        handle.sqlite
          .prepare("UPDATE connectors SET enabled = 0 WHERE id = ?")
          .run(row.id);
        continue;
      }

      const { projectMap: _drop, ...rest } = config;
      for (const [slug, projectId] of Object.entries(
        projectMap as Record<string, unknown>,
      )) {
        if (typeof projectId !== "string" || !projectId) continue;
        const project = handle.sqlite
          .prepare("SELECT id FROM projects WHERE id = ?")
          .get(projectId);
        if (!project) continue;
        if (connectorRepo.getByProject(projectId, "sentry")) continue;

        const newId = `con_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
        const now = Date.now();
        handle.sqlite
          .prepare(
            `INSERT INTO connectors
               (id, type, project_id, name, config_enc, enabled, poll_ms, next_run_at, attempts, created_at, updated_at)
             VALUES (?, 'sentry', ?, ?, ?, 1, ?, ?, 0, ?, ?)`,
          )
          .run(
            newId,
            projectId,
            row.name || "Sentry",
            Buffer.from(
              JSON.stringify({ ...rest, projectSlug: slug }),
              "utf8",
            ),
            row.poll_ms || 300_000,
            now,
            now,
            now,
          );
        handle.sqlite
          .prepare(
            "UPDATE issues SET connector_id = ? WHERE connector_id = ? AND source_project_slug = ?",
          )
          .run(newId, row.id, slug);
      }

      handle.sqlite
        .prepare("UPDATE connectors SET enabled = 0 WHERE id = ?")
        .run(row.id);
    }
    setSetting(handle, "connector_split_v1", "1");
  });
  tx();
}

function makeSentryClient(config: SentryConfig): SentryHttpClient {
  return new SentryHttpClient({
    baseUrl: config.baseUrl,
    orgSlug: config.orgSlug,
    projectSlug: config.projectSlug,
    token: config.token,
    query: config.query,
    statsPeriod: config.statsPeriod,
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type SyncResult = { inserted: number; updated: number };
const syncRuns = new Map<string, Promise<SyncResult>>();

/** 同一连接器并发同步时复用同一个进行中的 Promise，避免手动/定时互相打断。 */
function syncConnector(record: ConnectorRecord): Promise<SyncResult> {
  const running = syncRuns.get(record.id);
  if (running) return running;
  const run = doSyncConnector(record).finally(() => syncRuns.delete(record.id));
  syncRuns.set(record.id, run);
  return run;
}

async function doSyncConnector(record: ConnectorRecord): Promise<SyncResult> {
  {
    const config = readSentryConfig(record.config);
    const client = makeSentryClient(config);

    const raws: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < config.maxPages; page += 1) {
      const pageResult = await client.listIssues(cursor);
      raws.push(...pageResult.issues);
      cursor = pageResult.nextCursor;
      if (!cursor) break;
    }

    const issues = raws.map((raw) => normalizeSentryIssue(raw));
    const report = await issueRepo.ingest({ connectorId: record.id, issues });

    // 数据源属于项目，问题固定绑定到来源项目；已有人工绑定时不会覆盖。
    let warning: string | null = null;
    const projectId = record.projectId;
    if (!projectId) throw new Error("PROJECT_SLUG_REQUIRED");
    const project = handle.sqlite
      .prepare("SELECT id, enabled FROM projects WHERE id = ?")
      .get(projectId) as { id: string; enabled: number } | undefined;
    if (!project) {
      throw new Error("PROJECT_NOT_FOUND");
    }
    if (!project.enabled) {
      warning = "PROJECT_DISABLED";
    }
    for (const issue of issues) {
      const issueRowId = issueRepo.idFor(record.id, issue.externalId);
      if (!issueRowId) continue;
      await bindingRepo.bind(issueRowId, projectId, "auto");
    }

    if (config.includeStacktrace) {
      const inserted = new Set(report.inserted);
      const targets = [
        ...report.inserted,
        ...issueRepo
          .missingStackTrace(record.id, 50)
          .map((row) => row.externalId)
          .filter((externalId) => !inserted.has(externalId)),
      ].slice(0, 50);

      for (const externalId of targets) {
        try {
          const event = await client.fetchLatestEvent(externalId);
          if (event) {
            issueRepo.updateStackTrace(
              record.id,
              externalId,
              stackFromEvent(event),
              fingerprintFromEvent(event),
            );
          }
        } catch (err) {
          warning = `STACKTRACE_FAILED:${externalId}`;
          process.stderr.write(`STACKTRACE_FAILED ${externalId} ${String(err)}\n`);
        }
        await sleep(120);
      }
    }

    const now = Date.now();
    connectorRepo.setRunResult(record.id, {
      nextRunAt: now + record.pollMs,
      attempts: 0,
      lastError: null,
      lastWarning: warning,
      lastSyncedAt: now,
    });
    emit({
      type: "issues_synced",
      connectorId: record.id,
      inserted: report.inserted.length,
      updated: report.updated.length,
    });
    return { inserted: report.inserted.length, updated: report.updated.length };
  }
}

async function runConnector(record: ConnectorRecord) {
  try {
    return await syncConnector(record);
  } catch (err) {
    const attempts = record.attempts + 1;
    connectorRepo.setRunResult(record.id, {
      nextRunAt: Date.now() + nextDelay(attempts),
      attempts,
      lastError: String(err instanceof Error ? err.message : err).slice(0, 500),
      lastWarning: null,
      lastSyncedAt: record.lastSyncedAt,
    });
    throw err;
  }
}

let connectorTickBusy = false;
async function connectorTick(): Promise<void> {
  if (connectorTickBusy) return;
  connectorTickBusy = true;
  try {
    for (const record of connectorRepo.due()) {
      try {
        await runConnector(record);
      } catch (err) {
        process.stderr.write(`CONNECTOR_SYNC_FAILED ${record.id} ${String(err)}\n`);
      }
    }
  } finally {
    connectorTickBusy = false;
  }
}

setInterval(() => void connectorTick(), 30_000);
setTimeout(() => void connectorTick(), 3_000);

/**
 * 把旧「全局连接器」名下、属于这个 Sentry 项目的问题迁到项目连接器上，
 * 避免重新配置数据源后同步出重复问题。
 */
function adoptLegacyIssues(
  connectorId: string,
  projectSlug: string,
): Array<{ id: string; externalId: string }> {
  const orphans = handle.sqlite
    .prepare(
      `SELECT i.id, i.external_id FROM issues i
         JOIN connectors c ON c.id = i.connector_id
        WHERE c.project_id IS NULL
          AND c.type = 'sentry'
          AND i.source_project_slug = ?
          AND i.connector_id <> ?`,
    )
    .all(projectSlug, connectorId) as Array<{
    id: string;
    external_id: string;
  }>;

  const adopted: Array<{ id: string; externalId: string }> = [];
  for (const row of orphans) {
    const duplicate = handle.sqlite
      .prepare("SELECT 1 FROM issues WHERE connector_id = ? AND external_id = ?")
      .get(connectorId, row.external_id);
    if (duplicate) {
      handle.sqlite
        .prepare("DELETE FROM issue_project_bindings WHERE issue_id = ?")
        .run(row.id);
      handle.sqlite.prepare("DELETE FROM issues WHERE id = ?").run(row.id);
      continue;
    }
    handle.sqlite
      .prepare("UPDATE issues SET connector_id = ? WHERE id = ?")
      .run(connectorId, row.id);
    adopted.push({ id: row.id, externalId: row.external_id });
  }
  return adopted;
}

async function updateDataSource(args: {
  projectId: string;
  enabled: boolean;
  config: SentryConfig;
  pollMs?: number;
}) {
  const project = handle.sqlite
    .prepare("SELECT id FROM projects WHERE id = ?")
    .get(args.projectId);
  if (!project) throw new Error("PROJECT_NOT_FOUND");

  const stored = connectorRepo.getByProject(args.projectId, "sentry");
  const resolved: SentryConfig = {
    ...args.config,
    token:
      args.config.token ||
      String((stored?.config as Record<string, unknown> | undefined)?.token ?? ""),
  };
  readSentryConfig(resolved as unknown as Record<string, unknown>);

  const record = connectorRepo.upsertForProject({
    projectId: args.projectId,
    type: "sentry",
    name: "Sentry",
    config: resolved as unknown as Record<string, unknown>,
    pollMs: args.pollMs,
    enabled: args.enabled,
  });
  // 保存后允许立刻参与下一轮调度
  handle.sqlite
    .prepare("UPDATE connectors SET next_run_at = ? WHERE id = ?")
    .run(Date.now(), record.id);

  for (const row of adoptLegacyIssues(record.id, resolved.projectSlug)) {
    await bindingRepo.bind(row.id, args.projectId, "auto");
  }
  // token / 组织变化可能解除此前的 401/403 阻断
  issueRepo.clearBlockedForProject(args.projectId);
  return dataSourceView(record);
}

async function testDataSource(args: {
  projectId?: string;
  config: SentryConfig;
}) {
  const stored = args.projectId
    ? connectorRepo.getByProject(args.projectId, "sentry")
    : null;

  let config = args.config;
  if (!config.token && stored) {
    config = {
      ...config,
      token: String((stored.config as Record<string, unknown>).token ?? ""),
    };
  }
  if (!config.token) throw new Error("TOKEN_REQUIRED");

  // 测试不要求 projectSlug，但需要能列出组织下的项目供选择
  const { projectSlug: _ignored, ...rest } = config;
  return makeSentryClient({ ...rest, projectSlug: "" }).testConnection();
}

async function syncDataSourceNow(projectId: string) {
  const record = connectorRepo.getByProject(projectId, "sentry");
  if (!record) throw new Error("DATA_SOURCE_NOT_CONFIGURED");
  return runConnector(record);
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

/**
 * 删除项目及其全部关联数据：问题、绑定、数据源连接器、任务与 worktree。
 * 有未结束的任务时拒绝，避免删除正在执行的运行目录。
 */
async function removeProject(projectId: string) {
  const project = handle.sqlite
    .prepare("SELECT id, path FROM projects WHERE id = ?")
    .get(projectId) as { id: string; path: string } | undefined;
  if (!project) throw new Error("PROJECT_NOT_FOUND");

  const active = (
    handle.sqlite
      .prepare(
        `SELECT COUNT(*) AS n FROM agent_tasks
          WHERE project_id = ?
            AND status NOT IN ('COMPLETED', 'FAILED', 'CANCELLED')`,
      )
      .get(project.id) as { n: number }
  ).n;
  if (active > 0) throw new Error("PROJECT_HAS_ACTIVE_TASKS");

  const taskRows = handle.sqlite
    .prepare("SELECT id FROM agent_tasks WHERE project_id = ?")
    .all(project.id) as Array<{ id: string }>;
  const issueRows = handle.sqlite
    .prepare(
      `SELECT DISTINCT id FROM issues
        WHERE connector_id IN (SELECT id FROM connectors WHERE project_id = ?)
           OR id IN (SELECT issue_id FROM issue_project_bindings WHERE project_id = ?)`,
    )
    .all(project.id, project.id) as Array<{ id: string }>;
  const worktreeRows = handle.sqlite
    .prepare("SELECT path FROM worktrees WHERE project_id = ?")
    .all(project.id) as Array<{ path: string }>;

  const tx = handle.sqlite.transaction(() => {
    handle.sqlite
      .prepare(
        `DELETE FROM knowledge_documents
          WHERE project_id = ?
             OR issue_id IN (SELECT issue_id FROM issue_project_bindings WHERE project_id = ?)
             OR task_id IN (SELECT id FROM agent_tasks WHERE project_id = ?)`,
      )
      .run(project.id, project.id, project.id);
    handle.sqlite
      .prepare("DELETE FROM agent_tasks WHERE project_id = ?")
      .run(project.id);
    handle.sqlite
      .prepare("DELETE FROM connectors WHERE project_id = ?")
      .run(project.id);
    const deleteIssue = handle.sqlite.prepare("DELETE FROM issues WHERE id = ?");
    for (const row of issueRows) deleteIssue.run(row.id);
    handle.sqlite
      .prepare("DELETE FROM issue_project_bindings WHERE project_id = ?")
      .run(project.id);
    handle.sqlite.prepare("DELETE FROM projects WHERE id = ?").run(project.id);
  });
  tx();

  const removed = new Set<string>();
  for (const row of worktreeRows) removed.add(row.path);
  for (const task of taskRows) removed.add(join(worktreeRoot, task.id));
  for (const path of removed) {
    if (!existsSync(path)) continue;
    try {
      await removeWorktree(path);
    } catch {
      rmSync(path, { recursive: true, force: true });
    }
  }
  try {
    await gitExec(project.path, ["worktree", "prune"]);
  } catch {
    /* 项目目录可能已不存在 */
  }

  if (basename(project.path) === "demo-repo") {
    rmSync(project.path, { recursive: true, force: true });
    setSetting(handle, "demo_seeded", "removed");
  }
  memoryRefresher.schedule(project.id);
  return { deleted: true };
}

/**
 * 删除问题及其历史运行记录、worktree。
 * 只有任务仍在运行时拒绝；已完成/失败/取消的任务随问题一起清理。
 */
async function removeIssue(issueId: string) {
  const issue = handle.sqlite
    .prepare("SELECT id FROM issues WHERE id = ?")
    .get(issueId) as { id: string } | undefined;
  if (!issue) throw new Error("ISSUE_NOT_FOUND");

  const active = (
    handle.sqlite
      .prepare(
        `SELECT COUNT(*) AS n FROM agent_tasks
          WHERE issue_id = ?
            AND status NOT IN ('COMPLETED', 'FAILED', 'CANCELLED')`,
      )
      .get(issueId) as { n: number }
  ).n;
  if (active > 0) throw new Error("ISSUE_HAS_ACTIVE_TASKS");

  const taskRows = handle.sqlite
    .prepare("SELECT id FROM agent_tasks WHERE issue_id = ?")
    .all(issueId) as Array<{ id: string }>;
  const worktreeRows = handle.sqlite
    .prepare(
      `SELECT w.path FROM worktrees w
         JOIN agent_tasks t ON t.id = w.task_id
        WHERE t.issue_id = ?`,
    )
    .all(issueId) as Array<{ path: string }>;
  const projectPaths = handle.sqlite
    .prepare(
      `SELECT DISTINCT p.path FROM projects p
         JOIN agent_tasks t ON t.project_id = p.id
        WHERE t.issue_id = ?`,
    )
    .all(issueId) as Array<{ path: string }>;
  const projectIds = new Set(
    (
      handle.sqlite
        .prepare(
          `SELECT project_id FROM agent_tasks WHERE issue_id = ?
           UNION SELECT project_id FROM issue_project_bindings WHERE issue_id = ?`,
        )
        .all(issueId, issueId) as Array<{ project_id: string }>
    ).map((row) => row.project_id),
  );
  const deletedDocs = handle.sqlite
    .prepare(
      `SELECT id FROM knowledge_documents
        WHERE issue_id = ?
           OR task_id IN (SELECT id FROM agent_tasks WHERE issue_id = ?)`,
    )
    .all(issueId, issueId) as Array<{ id: string }>;

  const tx = handle.sqlite.transaction(() => {
    knowledgeStore.pruneTopicSources(
      deletedDocs.map((row) => row.id),
      Date.now(),
    );
    handle.sqlite
      .prepare(
        `DELETE FROM knowledge_documents
          WHERE issue_id = ?
             OR task_id IN (SELECT id FROM agent_tasks WHERE issue_id = ?)`,
      )
      .run(issueId, issueId);
    handle.sqlite
      .prepare("DELETE FROM issue_project_bindings WHERE issue_id = ?")
      .run(issueId);
    handle.sqlite.prepare("DELETE FROM issues WHERE id = ?").run(issueId);
  });
  tx();

  const removed = new Set<string>();
  for (const row of worktreeRows) removed.add(row.path);
  for (const task of taskRows) removed.add(join(worktreeRoot, task.id));
  for (const path of removed) {
    if (!existsSync(path)) continue;
    try {
      await removeWorktree(path);
    } catch {
      rmSync(path, { recursive: true, force: true });
    }
  }
  for (const row of projectPaths) {
    try {
      await gitExec(row.path, ["worktree", "prune"]);
    } catch {
      /* 项目目录可能已不存在 */
    }
  }
  for (const projectId of projectIds) memoryRefresher.schedule(projectId);
  return { deleted: true };
}

const mergeDeps: TaskMergeDeps = {
  getTask: (id) => {
    const row = handle.sqlite
      .prepare(
        `SELECT id, issue_id, project_id, status, origin,
                merged_at, merge_commit, merged_branch
           FROM agent_tasks WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      issueId: String(row.issue_id),
      projectId: String(row.project_id),
      status: String(row.status),
      origin: String(row.origin ?? "manual"),
      mergedAt: row.merged_at === null || row.merged_at === undefined ? null : Number(row.merged_at),
      mergeCommit: row.merge_commit ? String(row.merge_commit) : null,
      mergedBranch: row.merged_branch ? String(row.merged_branch) : null,
    };
  },
  getProject: (id) => {
    const row = handle.sqlite
      .prepare("SELECT path, use_worktree, default_branch FROM projects WHERE id = ?")
      .get(id) as
      | { path: string; use_worktree: number; default_branch: string }
      | undefined;
    return row
      ? {
          path: row.path,
          useWorktree: Boolean(row.use_worktree),
          defaultBranch: row.default_branch,
        }
      : null;
  },
  getIssueTitle: (issueId) => {
    const row = handle.sqlite
      .prepare("SELECT title FROM issues WHERE id = ?")
      .get(issueId) as { title: string } | undefined;
    return row?.title ?? null;
  },
  git: {
    listBranches,
    currentBranch,
    isDirty,
    branchExists,
    mergeBranch,
    deleteBranch,
  },
  setMerge: (id, input) => tasks.setMerge(id, input),
  cleanupWorktree: async (taskId) => {
    const path = join(worktreeRoot, taskId);
    if (existsSync(path)) await removeWorktree(path);
  },
  isWorktreeDirty: async (taskId) => {
    const path = join(worktreeRoot, taskId);
    return existsSync(path) ? isDirty(path) : false;
  },
  commitWorktree: async (taskId) => {
    const path = join(worktreeRoot, taskId);
    if (!existsSync(path)) return null;
    return commitAll(path, `devpilot: ${taskId.slice(0, 8)}`);
  },
  worktreeRoot,
  now: () => Date.now(),
  log: async (taskId, payload) => {
    await logging.append(taskId, "merge", payload, Date.now());
  },
};

const server = createRpcServer(
  {
    ping: async () => ({ pong: true }),
    "issues.list": async (args) => listIssues((args ?? {}) as never),
    "issues.get": async (args) => getIssue((args as { issueId: string }).issueId),
    "issues.update": async (args) => updateIssue(args as never),
    "issues.delete": async (args) => removeIssue((args as { issueId: string }).issueId),
    "issues.bindProject": async (args) => {
      const { issueId, projectId } = args as {
        issueId: string;
        projectId: string | null;
      };
      return bindProject(issueId, projectId);
    },
    "issues.stats": async () => issueStats(),
    "projects.dataSource.get": async (args) =>
      getDataSource((args as { projectId: string }).projectId),
    "projects.dataSource.update": async (args) =>
      updateDataSource(args as never),
    "projects.dataSource.test": async (args) => testDataSource(args as never),
    "projects.dataSource.syncNow": async (args) =>
      syncDataSourceNow((args as { projectId: string }).projectId),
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
        autoFix,
        autoFixRequireApproval,
        autoFixMinConfidence,
        autoFixMinSeverity,
        autoFixMaxQueued,
        autoFixDailyBudgetCny,
        autoSummary,
      } = args as {
        name: string;
        path: string;
        defaultBranch?: string;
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
      };
      const project = await registerProject(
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
          store: { insert: async (row) => projectRepo.insert(row) },
          reservedDir: worktreeRoot,
        },
      );
      updateProject(handle, {
        id: project.id,
        autoFix,
        autoFixRequireApproval,
        autoFixMinConfidence,
        autoFixMinSeverity,
        autoFixMaxQueued,
        autoFixDailyBudgetCny,
        useWorktree,
        autoSummary,
      });
      if (autoFix) issueRepo.clearBlockedForProject(project.id);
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
        autoFix,
        autoFixRequireApproval,
        autoFixMinConfidence,
        autoFixMinSeverity,
        autoFixMaxQueued,
        autoFixDailyBudgetCny,
        autoSummary,
      } = args as {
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
      };
      updateProject(handle, {
        id,
        name,
        defaultBranch,
        enabled,
        commands,
        allowBash,
        allowNetwork,
        useWorktree,
        autoFix,
        autoFixRequireApproval,
        autoFixMinConfidence,
        autoFixMinSeverity,
        autoFixMaxQueued,
        autoFixDailyBudgetCny,
        autoSummary,
      });
      if (autoFix === true) issueRepo.clearBlockedForProject(id);
      return listProjects();
    },
    "projects.delete": async (args) =>
      removeProject((args as { id: string }).id),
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
    "knowledge.list": async (args) => knowledgeRpc.list((args ?? {}) as never),
    "knowledge.get": async (args) => knowledgeRpc.get(args as never),
    "knowledge.forTask": async (args) => knowledgeRpc.forTask(args as never),
    "knowledge.generate": async (args) => knowledgeRpc.generate(args as never),
    "knowledge.update": async (args) => knowledgeRpc.update(args as never),
    "knowledge.setStatus": async (args) =>
      knowledgeRpc.setStatus(args as never),
    "knowledge.consolidate": async (args) =>
      knowledgeRpc.consolidate(args as never),
    "knowledge.create": async (args) =>
      knowledgeRpc.create(args as never),
    "knowledge.delete": async (args) => knowledgeRpc.remove(args as never),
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
    "tasks.mergeTargets": async (args) =>
      getMergeTargets(mergeDeps, (args as { taskId: string }).taskId),
    "tasks.merge": async (args) => {
      const input = args as {
        taskId: string;
        targetBranch: string;
        removeWorktree: boolean;
      };
      const result = await mergeTask(mergeDeps, input);
      const row = mergeDeps.getTask(input.taskId);
      if (row) {
        emit({
          type: "task_changed",
          taskId: row.id,
          issueId: row.issueId,
          status: "COMPLETED",
        });
      }
      return result;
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
      const { taskId, approvalId, comment, patch } = args as {
        taskId: string;
        approvalId: string;
        comment?: string;
        patch?: Record<string, unknown>;
      };
      const result = await manager.approvePlan(
        taskId,
        approvalId,
        patch,
        comment?.trim() || null,
      );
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
