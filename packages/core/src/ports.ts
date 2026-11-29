import type { TaskStatus, TaskStep } from "./status.ts";

export interface Lease {
  owner: string;
  generation: number;
  until: number;
}

export interface TaskView {
  id: string;
  issueId: string;
  projectId: string;
  status: string;
  step: string | null;
  attempt: number;
  maxAttempts: number;
  planJson: string | null;
  origin: string;
  baseCommit: string | null;
}

export interface TaskStore {
  create(
    input: {
      id: string;
      issueId: string;
      projectId: string;
      origin?: "manual" | "auto";
      baseCommit?: string | null;
      maxAttempts?: number;
    },
    now?: number,
  ): Promise<void>;
  get(id: string): Promise<TaskView | null>;
  acquireLease(
    id: string,
    owner: string,
    ttlMs: number,
    now?: number,
  ): Promise<Lease | null>;
  releaseLease(id: string, lease: Lease): Promise<void>;
  renewLease(
    id: string,
    lease: Lease,
    ttlMs: number,
    now?: number,
  ): Promise<boolean>;
  updateFenced(
    id: string,
    lease: Lease,
    patch: { status?: TaskStatus; step?: TaskStep | null },
    now?: number,
  ): Promise<number>;
  setPlan(id: string, lease: Lease, planJson: string, now?: number): Promise<number>;
  setBaseCommit(id: string, commit: string, now?: number): Promise<void>;
  bumpAttempt(id: string, lease: Lease, now?: number): Promise<number>;
  markStarted(id: string, now?: number): Promise<void>;
  markFinished(id: string, status: TaskStatus, now?: number): Promise<void>;
  addCost(id: string, costUsd: number): Promise<void>;
  requestCancel(id: string, now?: number): Promise<boolean>;
  cancelImmediate(id: string, now?: number): Promise<boolean>;
  isCancelRequested(id: string): Promise<boolean>;
}

export interface StepStore {
  startStep(
    taskId: string,
    step: TaskStep,
    inputHash: string,
    lease: Lease,
    now?: number,
  ): Promise<string | null>;
  completeStep(
    runId: string,
    taskId: string,
    lease: Lease,
    output: string,
    now?: number,
  ): Promise<boolean>;
  abandonStaleRuns(taskId: string, lease: Lease, now?: number): Promise<number>;
  findReusableRun(
    taskId: string,
    step: TaskStep,
    inputHash: string,
  ): Promise<{ id: string; output: string } | null>;
  findRunning(
    taskId: string,
    step: TaskStep,
  ): Promise<{ id: string; lease_generation: number } | null>;
  getLatestDone(taskId: string, step: TaskStep): Promise<{ output: string } | null>;
  listDone(
    taskId: string,
    step: TaskStep,
  ): Promise<Array<{ attempt: number; output: string }>>;
}

export interface ApprovalView {
  id: string;
  taskId: string;
  status: string;
  payload: string;
  comment: string | null;
  requestedAt: number;
}

export interface ApprovalStore {
  create(
    input: {
      id: string;
      taskId: string;
      gate: "plan" | "tool";
      payloadHash: string;
      payload: string;
    },
    now?: number,
  ): Promise<void>;
  getPending(taskId: string): Promise<ApprovalView | null>;
  get(id: string): Promise<ApprovalView | null>;
  listForTask(taskId: string): Promise<ApprovalView[]>;
  decide(
    id: string,
    decision: "approved" | "rejected",
    comment?: string | null,
    now?: number,
    decidedBy?: "human" | "auto",
  ): Promise<boolean>;
}

export interface LogStore {
  append(taskId: string, kind: string, payload: unknown, now?: number): Promise<number>;
}

export type TaskNotificationKind =
  | "plan_review"
  | "completed"
  | "failed"
  | "autofix_blocked";

export interface TaskNotifier {
  notify(
    input: {
      kind: TaskNotificationKind;
      taskId: string;
      issueId: string;
      issueTitle: string;
      projectId?: string;
    },
    now?: number,
  ): Promise<void>;
}

export interface ProjectView {
  id: string;
  path: string;
  defaultBranch: string;
  allowBash?: boolean;
  allowNetwork?: boolean;
  useWorktree?: boolean;
  autoFix?: boolean;
  autoFixRequireApproval?: boolean;
  autoFixMinConfidence?: string;
  autoSummary?: boolean;
}

export interface PostmortemEnqueuePort {
  enqueue(taskId: string): Promise<void>;
}

export interface MemoryEntry {
  id: string;
  kind: "topic" | "postmortem";
  fileName: string;
  title: string;
  summary: string;
  tags: string[];
  pinned: boolean;
}

export interface MemoryProjection {
  dir: string;
  indexText: string;
  entries: MemoryEntry[];
}

export interface MemoryPort {
  materialize(projectId: string): Promise<MemoryProjection | null>;
}

export interface IssueView {
  id: string;
  title: string;
  descriptionMd: string;
  identifier?: string;
  /** 结构化堆栈 JSON（Sentry 等来源），由 planPrompt 压缩后交给 Agent */
  stackTrace?: string | null;
}

export type Inspection =
  | { state: "absent" }
  | { state: "complete"; output: { branch: string; head: string } }
  | { state: "partial"; detail: string };

export interface GitPort {
  inspectWorktree(path: string): Promise<Inspection>;
  createWorktree(input: {
    repoPath: string;
    destPath: string;
    branch: string;
    baseRef: string;
  }): Promise<{ path: string; branch: string; baseCommit: string }>;
  captureWorktreeTree(path: string, baseTree?: string): Promise<string>;
  /** 把 worktree 的改动提交到任务分支；无改动返回 null */
  commitAll(path: string, message: string): Promise<string | null>;
  collectPatch(
    path: string,
    baseTree: string,
  ): Promise<{ patch: string; stat: string }>;
}

export interface AgentPort {
  runAgent(
    req: {
      taskId: string;
      phase: "plan" | "execute" | "review";
      cwd: string;
      prompt: string;
      limits: { maxTurns: number; maxBudgetUsd: number; timeoutMs: number };
      outputSchema?: object;
      readableDirs?: string[];
      permissions?: { allowBash: boolean; allowNetwork: boolean };
      signal?: AbortSignal;
    },
    onEvent: (event: { kind: string; payload: unknown }) => void,
  ): Promise<{
    sessionId: string;
    subtype: string;
    structured?: unknown;
    text?: string;
    costUsd: number;
    errorMessage?: string;
    claudeCodeVersion?: string;
  }>;
}

export interface CommandPort {
  run(
    name: string,
    ctx: { taskId: string; cwd: string },
  ): Promise<{ exitCode: number; output: string }>;
}

export interface TaskManagerDeps {
  tasks: TaskStore;
  steps: StepStore;
  approvals: ApprovalStore;
  logs: LogStore;
  notifier?: TaskNotifier;
  postmortems?: PostmortemEnqueuePort;
  memory?: MemoryPort;
  projects: { get(id: string): Promise<ProjectView | null> };
  issues: { get(id: string): Promise<IssueView | null> };
  git: GitPort;
  agent: AgentPort;
  commands: CommandPort;
  now(): number;
  newId(): string;
  workerId: string;
  worktreeRoot: string;
  fixPlanSchema?: object;
  /** 长步骤期间续租的间隔；缺省不续租（测试与单进程同步调用） */
  heartbeatMs?: number;
}

export type Result<T = void> =
  | { ok: true; value?: T }
  | { ok: false; error: string };

export interface TaskManager {
  enqueue(input: {
    issueId: string;
    projectId: string;
    origin?: "manual" | "auto";
    baseCommit?: string | null;
  }): Promise<{ id: string }>;
  runOnce(taskId: string): Promise<{ status: string; step: string | null }>;
  approvePlan(
    taskId: string,
    approvalId: string,
    patch?: Record<string, unknown>,
    comment?: string | null,
  ): Promise<Result>;
  rejectPlan(taskId: string, approvalId: string, reason: string): Promise<Result>;
  cancel(taskId: string): Promise<Result>;
}
