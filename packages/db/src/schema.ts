import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** 只定义当前被仓储使用的表；新增表时同步 migration 与本文件。 */

export const agentTasks = sqliteTable("agent_tasks", {
  id: text("id").primaryKey(),
  issueId: text("issue_id").notNull(),
  projectId: text("project_id").notNull(),
  status: text("status").notNull(),
  step: text("step"),
  version: integer("version").notNull().default(0),
  planJson: text("plan_json"),
  planSessionId: text("plan_session_id"),
  execSessionId: text("exec_session_id"),
  attempt: integer("attempt").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(2),
  origin: text("origin").notNull().default("manual"),
  baseCommit: text("base_commit"),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  costUsd: real("cost_usd").notNull().default(0),
  model: text("model"),
  leaseOwner: text("lease_owner"),
  leaseUntil: integer("lease_until"),
  leaseGeneration: integer("lease_generation").notNull().default(0),
  cancelRequestedAt: integer("cancel_requested_at"),
  mergedAt: integer("merged_at"),
  mergeCommit: text("merge_commit"),
  mergedBranch: text("merged_branch"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  startedAt: integer("started_at"),
  finishedAt: integer("finished_at"),
});

export const taskStepRuns = sqliteTable("task_step_runs", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull(),
  step: text("step").notNull(),
  attempt: integer("attempt").notNull(),
  status: text("status").notNull(),
  inputHash: text("input_hash").notNull(),
  leaseOwner: text("lease_owner").notNull(),
  leaseGeneration: integer("lease_generation").notNull(),
  output: text("output"),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  startedAt: integer("started_at").notNull(),
  finishedAt: integer("finished_at"),
});

export const approvals = sqliteTable("approvals", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull(),
  gate: text("gate").notNull(),
  payloadHash: text("payload_hash").notNull(),
  payload: text("payload").notNull(),
  status: text("status").notNull(),
  requestedAt: integer("requested_at").notNull(),
  decidedAt: integer("decided_at"),
  comment: text("comment"),
  decidedBy: text("decided_by"),
});

export const postmortemJobs = sqliteTable("postmortem_jobs", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().unique(),
  state: text("state").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  leaseUntil: integer("lease_until"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const taskLogs = sqliteTable("task_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: text("task_id").notNull(),
  ts: integer("ts").notNull(),
  kind: text("kind").notNull(),
  level: text("level").notNull().default("info"),
  payload: text("payload"),
});
