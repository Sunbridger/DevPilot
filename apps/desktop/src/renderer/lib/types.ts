import type { IssueStage } from "@devpilot/shared";

export type Severity = "critical" | "high" | "medium" | "low" | "info";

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

export interface IssueSummary {
  id: string;
  identifier: string;
  number: number;
  title: string;
  descriptionMd: string;
  severity: Severity;
  source: string;
  sourceStatus: string;
  status: string;
  sourceUrl: string | null;
  stackTrace: string | null;
  sourceProjectSlug: string | null;
  releaseVersion: string | null;
  releaseCommit: string | null;
  autofixBlocked: string | null;
  projectId: string | null;
  projectName: string | null;
  stage: IssueStage;
  taskId: string | null;
  taskStatus: TaskStatus | null;
  taskStep: string | null;
  attempt: number;
  costUsd: number;
  cancelRequested: boolean;
  latestTaskId: string | null;
  latestTaskStatus: TaskStatus | null;
  firstSeenAt: number;
  lastSeenAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface TaskSummary {
  id: string;
  issueId: string;
  projectId: string;
  status: TaskStatus;
  step: string | null;
  attempt: number;
  maxAttempts: number;
  origin: "manual" | "auto";
  baseCommit: string | null;
  mergedAt: number | null;
  mergeCommit: string | null;
  mergedBranch: string | null;
  costUsd: number;
  errorCode: string | null;
  errorMessage: string | null;
  cancelRequested: boolean;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  updatedAt: number;
  issueIdentifier: string | null;
  issueTitle: string | null;
  severity: Severity | null;
  projectName: string | null;
}

export interface MergeTargets {
  taskBranch: string;
  defaultBranch: string;
  currentBranch: string | null;
  dirty: boolean;
  branches: string[];
  merged: { commit: string; branch: string; at: number } | null;
}

export interface MergeOutcome {
  commit: string;
  targetBranch: string;
  removedWorktree: boolean;
  warning: string | null;
}

export interface PlanEvidence {
  file: string;
  line: number;
  why: string;
}

export interface FixPlan {
  summary: string;
  rootCause: {
    statement: string;
    evidence: PlanEvidence[];
    confidence: "high" | "medium" | "low";
  };
  files: Array<{ path: string; reason: string }>;
  steps: Array<{ order: number; description: string }>;
  testPlan: string[];
  risks: string[];
  assumptions?: Array<{
    statement: string;
    ifWrong: string;
    impact: "low" | "high";
  }>;
  alternatives?: Array<{ approach: string; whyNot: string }>;
  blocked?: { reason: string; needed: string[] };
}

export interface CommandResult {
  exitCode: number;
  output: string;
  durationMs: number;
}

export interface PlanHistoryEntry {
  id: string;
  status: string;
  comment: string | null;
  requestedAt: number;
  summary: string | null;
}

export interface StepTiming {
  index: number;
  elapsedMs: number;
  startedAt: number | null;
}

export interface TaskDetail extends TaskSummary {
  plan: FixPlan | null;
  approvalId: string | null;
  planHistory: PlanHistoryEntry[];
  stepTimings: StepTiming[];
  diff: string | null;
  diffStat: string | null;
  baseline: CommandResult | null;
  verify: CommandResult | null;
  issue: {
    id: string;
    identifier: string;
    title: string;
    severity: Severity;
    source: string;
    sourceUrl: string | null;
    projectName: string | null;
  };
}

export interface IssueDetail extends IssueSummary {
  tasks: TaskSummary[];
}

export interface Project {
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
  autoFixMinConfidence: "low" | "medium" | "high";
  autoFixMinSeverity: Severity;
  autoFixMaxQueued: number;
  autoFixDailyBudgetCny: number;
  autoFixEnabledAt: number | null;
  autoSummary: boolean;
  autoFixQueued: number;
  autoFixSpentTodayCny: number;
  dataSource: ProjectDataSource | null;
  demo: boolean;
}

export type KnowledgeStatus = "draft" | "approved" | "archived";

export interface PostmortemSummary {
  id: string;
  title: string;
  summary: string | null;
  status: KnowledgeStatus;
  projectId: string | null;
  projectName: string | null;
  issueId: string | null;
  issueTitle: string | null;
  taskId: string | null;
  rootCauseConfidence: "verified" | "suspected";
  tags: string[];
  kind: "topic" | "postmortem";
  sourceIds: string[];
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PostmortemSource {
  id: string;
  title: string;
  status: string;
}

export interface PostmortemDoc extends PostmortemSummary {
  contentMd: string;
  sources?: PostmortemSource[];
}

export interface PostmortemJobView {
  state: "pending" | "running" | "done" | "failed";
  attempts: number;
  error: string | null;
}

export interface PostmortemForTask {
  doc: PostmortemDoc | null;
  job: PostmortemJobView | null;
}

export interface IssueStats {
  total: number;
  pendingReview: number;
  running: number;
  completed: number;
  failed: number;
  todo: number;
  stages: Record<string, number>;
  projects: Array<{ id: string; name: string; total: number; open: number }>;
}

export interface AgentStatus {
  sdkVersion: string;
  cliVersion: string | null;
  provider: "anthropic" | "custom";
  model: string | null;
  costReliable: boolean;
  activeTask: TaskSummary | null;
  recentRuns: TaskSummary[];
  last7d: {
    total: number;
    succeeded: number;
    finished: number;
    avgMs: number | null;
    costUsd: number;
    tokens: {
      input: number;
      output: number;
      cacheRead: number;
      cacheCreation: number;
      total: number;
    };
    estimatedCny: number | null;
  };
}

export interface ProjectHealth {
  pathExists: boolean;
  isGitRepo: boolean;
  hasUncommittedChanges: boolean;
  currentBranch: string | null;
  headCommit: string | null;
  checkedAt: number;
}

export interface AppInfo {
  version: string;
  electron: string;
  dbPath: string;
  worktreeRoot: string;
  sdkVersion: string;
}

export interface UpdateCheckResult {
  status: "no_release" | "up_to_date" | "update_available" | "error";
  current: string;
  latest?: string;
  url?: string | null;
  notes?: string | null;
  error?: string;
}

export type Settings = Record<string, string>;

export interface TaskEvent {
  id: number;
  taskId: string;
  ts: number;
  kind: string;
  level: string;
  payload: string | null;
}

export interface TaskNotification {
  kind: "plan_review" | "completed" | "failed" | "autofix_blocked";
  taskId: string;
  issueId: string;
  issueTitle: string;
  projectId?: string;
}

export type WorkerEvent =
  | { type: "task_event"; taskId: string; event: TaskEvent }
  | { type: "task_notification"; notification: TaskNotification }
  | { type: "task_changed"; taskId: string; issueId: string; status: string }
  | {
      type: "issues_synced";
      connectorId: string;
      inserted: number;
      updated: number;
    }
  | {
      type: "autofix_blocked";
      projectId: string;
      count: number;
      reasons: Record<string, number>;
    }
  | {
      type: "postmortem_changed";
      taskId: string;
      issueId: string;
      projectId: string;
      state: string;
    }
  | {
      type: "memory_compacted";
      projectId: string;
      state: "done" | "failed";
      topics: number;
    };

export interface SentryConfigView {
  baseUrl: string;
  orgSlug: string;
  /** 接口只返回掩码；编辑时留空表示沿用已保存的 token */
  token: string;
  projectSlug: string;
  query?: string;
  statsPeriod?: string;
  includeStacktrace: boolean;
  maxPages: number;
}

export interface ProjectDataSource {
  id: string;
  enabled: boolean;
  pollMs: number;
  nextRunAt: number | null;
  attempts: number;
  lastError: string | null;
  lastWarning: string | null;
  lastSyncedAt: number | null;
  config: SentryConfigView;
}

export interface DataSourceTestResult {
  organization: { id: string; slug: string; name: string };
  projects: Array<{ id: string; slug: string; name: string }>;
}
