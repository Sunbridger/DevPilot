import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { meetsConfidence } from "./autofix.ts";
import { transition } from "./transition.ts";
import { formatStackForPrompt } from "./issue.ts";
import { compactPlan } from "./plan.ts";
import type { TaskStatus, TaskStep } from "./status.ts";
import type {
  Lease,
  MemoryProjection,
  Result,
  TaskManager,
  TaskManagerDeps,
  TaskView,
} from "./ports.ts";

/**
 * 覆盖最长单步（Execute 超时 30 分钟）。
 * 代价：崩溃后最多 31 分钟才能被接管；Task 6 引入心跳后续租后再缩短。
 */
const LEASE_TTL_MS = 31 * 60_000;

function sha(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** 反馈只注入最近若干条并限制总长度，避免多轮修改把 prompt 撑爆。 */
const FEEDBACK_MAX_ITEMS = 8;
const FEEDBACK_MAX_CHARS = 1_500;
const FEEDBACK_TOTAL_CHARS = 6_000;

function recentFeedback(
  history: Array<{ status: string; comment: string | null }>,
): string[] {
  const texts = history
    .filter((approval) => approval.status === "rejected")
    .map((approval) => approval.comment?.trim() ?? "")
    .filter((text) => text.length > 0)
    .slice(-FEEDBACK_MAX_ITEMS)
    .map((text) =>
      text.length > FEEDBACK_MAX_CHARS ? `${text.slice(0, FEEDBACK_MAX_CHARS)}…` : text,
    );

  const picked: string[] = [];
  let total = 0;
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    const text = texts[index]!;
    if (total + text.length > FEEDBACK_TOTAL_CHARS) break;
    picked.unshift(text);
    total += text.length;
  }
  return picked;
}

/** MEMORY.md 已由 worker 按预算生成，这里只负责注入，不再自行拼条目。 */
function memorySection(memory: MemoryProjection | null): string {
  if (!memory || !memory.indexText.trim()) return "";
  return [
    "## 项目记忆（历史复盘，只读）",
    `目录：${memory.dir}`,
    memory.indexText.trim(),
    "规则：主题记忆优先；需要细节时用 Read 打开对应文件，最多读 3 篇；历史方案可能已过时，只能作为线索，根因与改法必须用当前代码证据重新验证，不得照搬。",
  ].join("\n");
}

function planPrompt(
  issue: { title: string; descriptionMd: string; stackTrace?: string | null } | null,
  feedback: string[] = [],
  previousPlan = "",
  memory: MemoryProjection | null = null,
): string {
  const stack = formatStackForPrompt(issue?.stackTrace ?? null);
  return [
    "你是 DevPilot 的修复规划器，只读分析，禁止修改文件。",
    `问题：${issue?.title ?? "unknown"}`,
    issue?.descriptionMd ?? "",
    stack ? `堆栈：\n${stack}` : "",
    previousPlan
      ? `上一版方案（已被驳回，请在它的基础上修正，不要重复同样的问题）：\n${previousPlan}`
      : "",
    feedback.length > 0
      ? [
          "审批人已对上一版方案提出反馈。新方案必须逐条吸收并修正，不要重复被指出的问题：",
          ...feedback.map((text, index) => `${index + 1}. ${text}`),
          "反馈中已明确确认的内容视为已知事实，不要再次列为高影响假设。",
        ].join("\n")
      : "",
    "输出必须严格符合 FixPlan JSON schema，形状如下：",
    JSON.stringify(
      {
        summary: "string",
        rootCause: {
          statement: "string",
          evidence: [{ file: "string", line: 1, why: "string" }],
          confidence: "high | medium | low",
        },
        files: [{ path: "string", reason: "string" }],
        steps: [{ order: 1, description: "string" }],
        testPlan: ["string"],
        risks: ["string"],
        assumptions: [
          {
            statement: "string",
            ifWrong: "string",
            impact: "high | low",
          },
        ],
        alternatives: [{ approach: "string", whyNot: "string" }],
      },
      null,
      2,
    ),
    "assumptions 与 alternatives 都是可选的；正常方案没有假设或备选时省略。",
    "confidence 只能放在 rootCause 内，不要放到顶层。",
    "不要向用户提问；遇到不确定时先继续 Read/Grep 验证。",
    "如果项目记忆索引非空，必须先 Read 至少一篇与当前问题最相关的复盘，再输出方案；没有相关复盘时在方案中说明理由。",
    "无法从代码确认的外部信息写入 assumptions，标注 impact。impact=high 只用于「假设不成立会改变代码行为或扩大影响面」的情况；只影响是否修复、不影响代码改动的假设标 low 或写入 risks。高影响假设且需要改代码时会让自动任务转人工。",
    "有多个改法时选影响面最小、容易回滚的，其他写入 alternatives。",
    "blocked 是可选字段：只有缺少产品决策或复现信息、完全无法安全产出方案时才输出 { reason, needed }；正常方案绝对不要输出 blocked。",
    "缺失文件/文档类问题：最多读 5 个直接相关文件，不做全仓扫描；evidence 可以指向预期路径和已检查的关键文件。",
    "不要读取 node_modules、spikes、release。",
    "尽量在 4 个 turn 内产出计划，计划保持简短。",
    "不确定的内容标为低置信度，不要编造。",
    memorySection(memory),
  ]
    .filter(Boolean)
    .join("\n");
}

function normalizePlan(
  structured: unknown,
): Record<string, unknown> | null {
  if (!structured || typeof structured !== "object") return null;
  const plan = structured as Record<string, unknown>;
  const rootCause = plan.rootCause;
  if (!rootCause || typeof rootCause !== "object") return null;

  const cause = rootCause as Record<string, unknown>;
  const raw = cause.confidence ?? plan.confidence;
  const confidence =
    raw === "high" || raw === "medium" || raw === "low" ? raw : "low";
  const normalized: Record<string, unknown> = {
    ...plan,
    rootCause: { ...cause, confidence },
  };
  delete normalized.confidence;
  return normalized;
}

function executePrompt(task: TaskView): string {
  return [
    "按已批准的修复计划修改代码。",
    "计划：",
    task.planJson ?? "{}",
    "只修改与该问题直接相关的文件；完成后运行项目测试并报告结果。",
  ].join("\n");
}

export function createTaskManager(deps: TaskManagerDeps): TaskManager {
  const workerId = deps.workerId;
  const worktreePathOf = (taskId: string) => join(deps.worktreeRoot, taskId);

  async function workspaceOf(task: TaskView) {
    const project = await deps.projects.get(task.projectId);
    if (!project) throw new Error("PROJECT_NOT_FOUND");
    return {
      project,
      path: project.useWorktree ? worktreePathOf(task.id) : project.path,
      permissions: {
        allowBash: project.allowBash !== false,
        allowNetwork: project.allowNetwork !== false,
      },
    };
  }
  const controllers = new Map<string, AbortController>();

  async function notifyTask(
    task: TaskView,
    kind: "plan_review" | "completed" | "failed",
  ): Promise<void> {
    if (!deps.notifier) return;
    try {
      await deps.notifier.notify(
        {
          kind,
          taskId: task.id,
          issueId: task.issueId,
          issueTitle: await issueTitle(task.issueId),
        },
        deps.now(),
      );
    } catch {
      /* 通知失败不能影响任务状态 */
    }
  }

  async function issueTitle(issueId: string): Promise<string> {
    try {
      const issue = await deps.issues.get(issueId);
      return issue?.title ?? "修复任务";
    } catch {
      return "修复任务";
    }
  }

  async function move(
    task: TaskView,
    lease: Lease,
    to: TaskStatus,
    step: TaskStep | null,
    opts?: { silent?: boolean },
  ): Promise<void> {
    const from = task.status as TaskStatus;
    const check = transition(from, to);
    if (!check.ok) throw new Error(`ILLEGAL_TRANSITION: ${from} -> ${to}`);
    const changed = await deps.tasks.updateFenced(
      task.id,
      lease,
      { status: to, step },
      deps.now(),
    );
    if (changed !== 1) throw new Error("LEASE_LOST");
    task.status = to;
    task.step = step;
    await deps.logs.append(task.id, "status", { status: to, step }, deps.now());

    if (to === "COMPLETED" || to === "FAILED" || to === "CANCELLED") {
      await deps.tasks.markFinished(task.id, to, deps.now());
    }
    if (to === "PLAN_REVIEW") {
      if (!opts?.silent) await notifyTask(task, "plan_review");
    } else if (to === "COMPLETED") {
      await notifyTask(task, "completed");
    } else if (to === "FAILED") {
      await notifyTask(task, "failed");
    }
  }

  async function isCancelRequested(taskId: string): Promise<boolean> {
    try {
      return await deps.tasks.isCancelRequested(taskId);
    } catch {
      return false;
    }
  }

  async function cancelFenced(task: TaskView, lease: Lease): Promise<void> {
    if (task.status === "CANCELLED" || task.status === "COMPLETED" || task.status === "FAILED") {
      return;
    }
    controllers.get(task.id)?.abort();
    try {
      await move(task, lease, "CANCELLED", null);
    } catch {
      await deps.tasks.cancelImmediate(task.id, deps.now());
      await deps.tasks.markFinished(task.id, "CANCELLED", deps.now());
      await deps.logs.append(task.id, "status", { status: "CANCELLED", step: null }, deps.now());
    }
  }

  /** 每个步骤开始前检查取消；返回 true 表示已取消，调用方应立即返回。 */
  async function checkCancel(task: TaskView, lease: Lease): Promise<boolean> {
    if (!(await isCancelRequested(task.id))) return false;
    await cancelFenced(task, lease);
    return true;
  }

  async function markFailed(task: TaskView, lease: Lease, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    if (await isCancelRequested(task.id)) {
      await cancelFenced(task, lease);
      return;
    }
    try {
      if (task.status !== "FAILED" && task.status !== "CANCELLED") {
        await move(task, lease, "FAILED", task.step as TaskStep | null);
      } else {
        await deps.tasks.markFinished(task.id, "FAILED", deps.now());
      }
    } catch {
      /* 状态已不可迁移，保留现状供人工处理 */
    }
    await deps.logs.append(task.id, "error", { message }, deps.now());
  }

  async function prepareWorkspace(task: TaskView, lease: Lease): Promise<void> {
    const project = await deps.projects.get(task.projectId);
    if (!project) throw new Error("PROJECT_NOT_FOUND");

    if (project.useWorktree) {
      const worktreePath = worktreePathOf(task.id);
      const inspection = await deps.git.inspectWorktree(worktreePath);
      if (inspection.state === "partial") throw new Error("WORKTREE_CONFLICT");

      if (inspection.state === "absent") {
        const runId = await deps.steps.startStep(
          task.id,
          "CREATE_WORKTREE",
          sha(`worktree:${task.projectId}`),
          lease,
          deps.now(),
        );
        const created = await deps.git.createWorktree({
          repoPath: project.path,
          destPath: worktreePath,
          branch: `devpilot/${task.id.slice(0, 8)}`,
          baseRef: task.baseCommit ?? project.defaultBranch,
        });
        if (!task.baseCommit) {
          task.baseCommit = created.baseCommit;
          await deps.tasks.setBaseCommit(task.id, created.baseCommit, deps.now());
        }
        if (runId) {
          await deps.steps.completeStep(runId, task.id, lease, "{}", deps.now());
        }
      }
    }

    await move(task, lease, "PLANNING", "RUN_PLAN");
  }

  async function runPlan(task: TaskView, lease: Lease): Promise<void> {
    if (await checkCancel(task, lease)) return;
    const { path: worktreePath, permissions, project } = await workspaceOf(task);
    const issue = await deps.issues.get(task.issueId);
    const history = await deps.approvals.listForTask(task.id);
    const feedback = recentFeedback(history);
    const lastRejected = [...history]
      .reverse()
      .find((approval) => approval.status === "rejected");
    const previousPlan = lastRejected ? compactPlan(lastRejected.payload) : "";
    let memory: MemoryProjection | null = null;
    try {
      memory = (await deps.memory?.materialize(task.projectId)) ?? null;
    } catch {
      await deps.logs.append(
        task.id,
        "memory_materialize_failed",
        {},
        deps.now(),
      );
    }
    const memoryReads = new Set<string>();
    const planInput = planPrompt(issue, feedback, previousPlan, memory);
    await deps.logs.append(
      task.id,
      "prompt",
      { phase: "plan", cwd: worktreePath, prompt: planInput },
      deps.now(),
    );
    const result = await deps.agent.runAgent(
      {
        taskId: task.id,
        phase: "plan",
        cwd: worktreePath,
        prompt: planInput,
        limits: {
          maxTurns: memory ? 20 : 16,
          maxBudgetUsd: memory ? 1 : 0.75,
          timeoutMs: 10 * 60_000,
        },
        outputSchema: deps.fixPlanSchema,
        readableDirs: memory ? [memory.dir] : undefined,
        permissions,
        signal: controllers.get(task.id)?.signal,
      },
      async (event) => {
        if (event.kind === "tool_use" && memory) {
          const payload = event.payload as {
            name?: unknown;
            input?: { file_path?: unknown };
          } | null;
          const filePath = payload?.input?.file_path;
          if (payload?.name === "Read" && typeof filePath === "string") {
            const entry = memory.entries.find(
              (item) =>
                filePath === join(memory.dir, item.fileName) ||
                filePath.endsWith(`/${item.fileName}`),
            );
            if (entry) memoryReads.add(entry.fileName);
          }
        }
        await deps.logs.append(task.id, event.kind, event.payload, deps.now());
      },
    );

    if (memory && memory.entries.length > 0) {
      const read = memory.entries.filter((entry) =>
        memoryReads.has(entry.fileName),
      );
      const unread = memory.entries
        .filter((entry) => !memoryReads.has(entry.fileName))
        .slice(0, 3);
      await deps.logs.append(
        task.id,
        "memory_refs",
        {
          docs: [...read, ...unread].map((entry) => ({
            ...entry,
            read: memoryReads.has(entry.fileName),
          })),
        },
        deps.now(),
      );
    }

    if (result.costUsd > 0) await deps.tasks.addCost(task.id, result.costUsd);
    if (await checkCancel(task, lease)) return;

    // structured 已由 SDK 的 outputFormat schema 校验；即使 subtype 是
    // error_max_turns，只要有合法计划就继续进入审批。
    const normalized = normalizePlan(result.structured);
    if (!normalized) {
      const detail = result.errorMessage ? `: ${result.errorMessage}` : "";
      throw new Error(`PLAN_FAILED: ${result.subtype}${detail}`);
    }

    const planJson = JSON.stringify(normalized);
    await deps.tasks.setPlan(task.id, lease, planJson, deps.now());

    const blocked = normalized.blocked as
      | { reason?: unknown; needed?: unknown }
      | undefined;
    if (blocked && typeof blocked === "object") {
      const reason =
        typeof blocked.reason === "string" && blocked.reason.trim()
          ? blocked.reason
          : "计划标记为 blocked，但未说明原因";
      const needed = Array.isArray(blocked.needed)
        ? blocked.needed.filter((item): item is string => typeof item === "string")
        : [];
      await deps.logs.append(
        task.id,
        "error",
        { code: "PLAN_BLOCKED", message: reason, reason, needed },
        deps.now(),
      );
      await move(task, lease, "FAILED", task.step as TaskStep | null);
      return;
    }

    await deps.approvals.create(
      {
        id: deps.newId(),
        taskId: task.id,
        gate: "plan",
        payloadHash: sha(planJson),
        payload: planJson,
      },
      deps.now(),
    );
    const autoEligible =
      task.origin === "auto" && project.autoFixRequireApproval === false;
    const rootCause = normalized.rootCause as Record<string, unknown>;
    const confidence =
      typeof rootCause.confidence === "string" ? rootCause.confidence : undefined;
    const confidenceOk = meetsConfidence(
      confidence,
      project.autoFixMinConfidence ?? "medium",
    );
    const assumptions = Array.isArray(normalized.assumptions)
      ? (normalized.assumptions as Array<Record<string, unknown>>)
      : [];
    const highImpact = assumptions.some((item) => item.impact === "high");
    // 不改代码的方案即使假设错了也不会造成代码副作用：允许自动跑到自测/完成
    const hasCodeChange =
      Array.isArray(normalized.files) && normalized.files.length > 0;
    const willAutoApprove =
      autoEligible && confidenceOk && !(highImpact && hasCodeChange);

    await move(task, lease, "PLAN_REVIEW", "RUN_PLAN", {
      silent: willAutoApprove,
    });

    if (autoEligible && !willAutoApprove) {
      await deps.logs.append(
        task.id,
        "autofix_escalated",
        {
          reason: confidenceOk ? "high_impact_assumption" : "low_confidence",
          confidence: confidence ?? "low",
        },
        deps.now(),
      );
      return;
    }
    if (willAutoApprove) {
      await autoApprove(task, lease);
    }
  }

  /** 自动任务且项目关闭审批时，在 PLAN_REVIEW 内立即批准。状态机不变。 */
  async function autoApprove(task: TaskView, lease: Lease): Promise<void> {
    const pending = await deps.approvals.getPending(task.id);
    if (!pending) return;
    const decided = await deps.approvals.decide(
      pending.id,
      "approved",
      "auto-approved",
      deps.now(),
      "auto",
    );
    if (!decided) return;
    await move(task, lease, "EXECUTING", "BASELINE_TESTS");
  }

  async function ensureBaseline(
    task: TaskView,
    lease: Lease,
    worktreePath: string,
  ): Promise<string> {
    const hash = sha(`baseline:${task.id}`);
    const existing = await deps.steps.findReusableRun(
      task.id,
      "BASELINE_TESTS",
      hash,
    );
    if (existing) return JSON.parse(existing.output).baseTree as string;

    const started = deps.now();
    const baseline = await deps.commands.run("baseline", {
      taskId: task.id,
      cwd: worktreePath,
    });
    const durationMs = deps.now() - started;
    const tree = await deps.git.captureWorktreeTree(worktreePath);
    const runId = await deps.steps.startStep(
      task.id,
      "BASELINE_TESTS",
      hash,
      lease,
      deps.now(),
    );
    if (runId) {
      await deps.steps.completeStep(
        runId,
        task.id,
        lease,
        JSON.stringify({
          baseTree: tree,
          exitCode: baseline.exitCode,
          output: baseline.output,
          durationMs,
        }),
        deps.now(),
      );
    }
    return tree;
  }

  async function retryOrFail(task: TaskView, lease: Lease): Promise<void> {
    if (task.attempt < task.maxAttempts) {
      await deps.tasks.bumpAttempt(task.id, lease, deps.now());
      task.attempt += 1;
      await move(task, lease, "EXECUTING", "RUN_EXECUTE");
      return;
    }
    await move(task, lease, "FAILED", task.step as TaskStep | null);
  }

  async function finishVerification(task: TaskView, lease: Lease): Promise<void> {
    if (await checkCancel(task, lease)) return;
    const { path: worktreePath, project } = await workspaceOf(task);
    const started = deps.now();
    const verify = await deps.commands.run("test", {
      taskId: task.id,
      cwd: worktreePath,
    });
    const durationMs = deps.now() - started;

    const verifyHash = sha(`verify:${task.id}:${task.attempt}`);
    const verifyRunId = await deps.steps.startStep(
      task.id,
      "VERIFY_TESTS",
      verifyHash,
      lease,
      deps.now(),
    );
    if (verifyRunId) {
      await deps.steps.completeStep(
        verifyRunId,
        task.id,
        lease,
        JSON.stringify({
          exitCode: verify.exitCode,
          output: verify.output,
          durationMs,
        }),
        deps.now(),
      );
    }

    if (verify.exitCode !== 0) {
      await retryOrFail(task, lease);
      return;
    }

    const baseline = await deps.steps.getLatestDone(task.id, "BASELINE_TESTS");
    const baseTree = baseline
      ? (JSON.parse(baseline.output).baseTree as string)
      : await deps.git.captureWorktreeTree(worktreePath);

    const { patch, stat } = await deps.git.collectPatch(worktreePath, baseTree);

    // Agent 改 .gitignore 可以把改动从 patch 里藏起来，直接判失败由人复核
    if (/diff --git a\/\.gitignore b\/\.gitignore/.test(patch)) {
      await move(task, lease, "FAILED", task.step as TaskStep | null);
      await deps.logs.append(task.id, "error", { code: "GITIGNORE_MODIFIED" }, deps.now());
      return;
    }

    // worktree 模式下把 Agent 改动落到任务分支，否则分支只有基线、合并会成为空操作
    if (project.useWorktree) {
      const commit = await deps.git.commitAll(
        worktreePath,
        `devpilot: ${task.id.slice(0, 8)}`,
      );
      if (commit) {
        await deps.logs.append(
          task.id,
          "commit",
          { commit, branch: `devpilot/${task.id.slice(0, 8)}` },
          deps.now(),
        );
      }
    }

    const runId = await deps.steps.startStep(
      task.id,
      "COLLECT_DIFF",
      sha(patch),
      lease,
      deps.now(),
    );
    if (runId) {
      await deps.steps.completeStep(
        runId,
        task.id,
        lease,
        JSON.stringify({ patch, stat }),
        deps.now(),
      );
    }
    await move(task, lease, "COMPLETED", "WRITE_REPORT");

    if (project.autoSummary) {
      try {
        await deps.postmortems?.enqueue(task.id);
      } catch {
        await deps.logs.append(
          task.id,
          "postmortem_enqueue_failed",
          {},
          deps.now(),
        );
      }
    }
  }

  async function executePhase(task: TaskView, lease: Lease): Promise<void> {
    if (await checkCancel(task, lease)) return;
    const { path: worktreePath, permissions } = await workspaceOf(task);

    await ensureBaseline(task, lease, worktreePath);
    if (await checkCancel(task, lease)) return;

    const executeInput = executePrompt(task);
    await deps.logs.append(
      task.id,
      "prompt",
      { phase: "execute", cwd: worktreePath, prompt: executeInput },
      deps.now(),
    );
    const result = await deps.agent.runAgent(
      {
        taskId: task.id,
        phase: "execute",
        cwd: worktreePath,
        prompt: executeInput,
        limits: { maxTurns: 40, maxBudgetUsd: 2, timeoutMs: 30 * 60_000 },
        permissions,
        signal: controllers.get(task.id)?.signal,
      },
      async (event) => {
        await deps.logs.append(task.id, event.kind, event.payload, deps.now());
      },
    );

    if (result.costUsd > 0) await deps.tasks.addCost(task.id, result.costUsd);
    if (await checkCancel(task, lease)) return;

    if (result.subtype !== "success") {
      await move(task, lease, "FAILED", task.step as TaskStep | null);
      await deps.logs.append(
        task.id,
        "error",
        { code: "AGENT_SESSION_FAILED", subtype: result.subtype },
        deps.now(),
      );
      return;
    }

    await move(task, lease, "VERIFYING", "VERIFY_TESTS");
    await finishVerification(task, lease);
  }

  async function runOnce(taskId: string) {
    const lease = await deps.tasks.acquireLease(
      taskId,
      workerId,
      LEASE_TTL_MS,
      deps.now(),
    );
    if (!lease) {
      const current = await deps.tasks.get(taskId);
      return { status: current?.status ?? "UNKNOWN", step: current?.step ?? null };
    }

    let heartbeat: NodeJS.Timeout | null = null;
    if (deps.heartbeatMs && deps.heartbeatMs > 0) {
      heartbeat = setInterval(() => {
        void deps.tasks
          .renewLease(taskId, lease, LEASE_TTL_MS, deps.now())
          .then((renewed) => {
            if (!renewed && heartbeat) {
              clearInterval(heartbeat);
              heartbeat = null;
            }
          })
          .catch(() => {
            /* 续租失败由后续 fenced 写入兜底 */
          });
      }, deps.heartbeatMs);
    }

    const controller = new AbortController();
    controllers.set(taskId, controller);

    try {
      await deps.steps.abandonStaleRuns(taskId, lease, deps.now());
      const task = await deps.tasks.get(taskId);
      if (!task) throw new Error("TASK_NOT_FOUND");

      if (task.status === "QUEUED") {
        await deps.tasks.markStarted(taskId, deps.now());
      }

      if (await checkCancel(task, lease)) {
        return { status: "CANCELLED", step: null };
      }

      switch (task.status as TaskStatus) {
        case "QUEUED":
          await move(task, lease, "PREPARING", "RESOLVE_PROJECT");
          break;
        case "PREPARING":
          await prepareWorkspace(task, lease);
          await runPlan(task, lease);
          break;
        case "PLANNING":
          // 规划阶段崩溃 / 计划被驳回后重新规划
          await runPlan(task, lease);
          break;
        case "EXECUTING":
          await executePhase(task, lease);
          break;
        case "VERIFYING":
          // 验证阶段崩溃：工作区与基线都在，直接重跑判定
          await finishVerification(task, lease);
          break;
        default:
          break;
      }
    } catch (err) {
      const current = await deps.tasks.get(taskId);
      if (current) await markFailed(current, lease, err);
    } finally {
      controllers.delete(taskId);
      if (heartbeat) clearInterval(heartbeat);
      await deps.tasks.releaseLease(taskId, lease);
    }

    const after = await deps.tasks.get(taskId);
    return { status: after?.status ?? "UNKNOWN", step: after?.step ?? null };
  }

  async function decideApproval(
    taskId: string,
    approvalId: string,
    decision: "approved" | "rejected",
    comment: string | null,
    patch?: Record<string, unknown>,
  ): Promise<Result> {
    const approval = await deps.approvals.get(approvalId);
    if (!approval || approval.taskId !== taskId) {
      return { ok: false, error: "NO_APPROVAL" };
    }
    const task = await deps.tasks.get(taskId);
    if (!task) return { ok: false, error: "TASK_NOT_FOUND" };

    // 幂等：决定已落库但状态没推进（崩溃/租约丢失）时，只补推进状态
    const alreadyDecided = approval.status === decision;
    if (!alreadyDecided && approval.status !== "pending") {
      return { ok: false, error: "ALREADY_DECIDED" };
    }
    if (task.status !== "PLAN_REVIEW") {
      return { ok: true };
    }

    const lease = await deps.tasks.acquireLease(
      taskId,
      workerId,
      LEASE_TTL_MS,
      deps.now(),
    );
    if (!lease) return { ok: false, error: "LEASE_BUSY" };

    try {
      if (!alreadyDecided) {
        const decided = await deps.approvals.decide(
          approvalId,
          decision,
          comment,
          deps.now(),
        );
        if (!decided) return { ok: false, error: "ALREADY_DECIDED" };
      }

      if (decision === "approved") {
        if (patch) {
          const merged = { ...JSON.parse(approval.payload), ...patch };
          await deps.tasks.setPlan(taskId, lease, JSON.stringify(merged), deps.now());
        }
        await move(task, lease, "EXECUTING", "BASELINE_TESTS");
      } else {
        await move(task, lease, "PLANNING", "RUN_PLAN");
      }
      return { ok: true };
    } finally {
      await deps.tasks.releaseLease(taskId, lease);
    }
  }

  async function cancel(taskId: string): Promise<Result> {
    const task = await deps.tasks.get(taskId);
    if (!task) return { ok: false, error: "TASK_NOT_FOUND" };
    if (task.status === "COMPLETED" || task.status === "FAILED" || task.status === "CANCELLED") {
      return { ok: false, error: "ALREADY_TERMINAL" };
    }

    controllers.get(taskId)?.abort();

    if (task.status === "QUEUED" || task.status === "PLAN_REVIEW") {
      const cancelled = await deps.tasks.cancelImmediate(taskId, deps.now());
      if (!cancelled) return { ok: false, error: "CANCEL_FAILED" };
      await deps.tasks.markFinished(taskId, "CANCELLED", deps.now());
      await deps.logs.append(taskId, "status", { status: "CANCELLED", step: null }, deps.now());
      return { ok: true };
    }

    const requested = await deps.tasks.requestCancel(taskId, deps.now());
    if (!requested) return { ok: false, error: "CANCEL_FAILED" };
    await deps.logs.append(taskId, "cancel_requested", { taskId }, deps.now());
    return { ok: true };
  }

  async function enqueue(input: {
    issueId: string;
    projectId: string;
    origin?: "manual" | "auto";
    baseCommit?: string | null;
  }) {
    const id = randomUUID();
    const auto = input.origin === "auto";
    await deps.tasks.create(
      {
        id,
        issueId: input.issueId,
        projectId: input.projectId,
        ...(input.origin ? { origin: input.origin } : {}),
        baseCommit: input.baseCommit ?? null,
        // 自动任务无人值守：attempt 从 0 开始，0 表示一次失败即终态
        ...(auto ? { maxAttempts: 0 } : {}),
      },
      deps.now(),
    );
    return { id };
  }

  return {
    enqueue,
    runOnce,
    approvePlan: (taskId, approvalId, patch, comment) =>
      decideApproval(taskId, approvalId, "approved", comment ?? null, patch),
    rejectPlan: (taskId, approvalId, reason) =>
      decideApproval(taskId, approvalId, "rejected", reason),
    cancel,
  };
}
