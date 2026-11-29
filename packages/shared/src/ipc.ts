import { z } from "zod";

const SeveritySchema = z.enum(["critical", "high", "medium", "low", "info"]);
const ConfidenceSchema = z.enum(["low", "medium", "high"]);
const CommandsSchema = z.record(z.array(z.string()));
const KnowledgeStatusSchema = z.enum(["draft", "approved", "archived"]);

const AutoFixFields = {
  autoFix: z.boolean().optional(),
  autoFixRequireApproval: z.boolean().optional(),
  autoFixMinConfidence: ConfidenceSchema.optional(),
  autoFixMinSeverity: SeveritySchema.optional(),
  autoFixMaxQueued: z.number().int().min(1).max(20).optional(),
  autoFixDailyBudgetCny: z.number().min(0).max(10_000).optional(),
};

export const SentryConfigSchema = z.object({
  baseUrl: z.string().trim().min(1).max(300),
  orgSlug: z.string().trim().min(1).max(200),
  token: z.string().max(500).default(""),
  /** 该本地项目对应的 Sentry 项目 slug；测试连接时可以为空 */
  projectSlug: z.string().trim().max(200).default(""),
  query: z.string().max(500).optional(),
  statsPeriod: z.string().max(20).optional(),
  includeStacktrace: z.boolean().default(true),
  maxPages: z.number().int().min(1).max(10).default(2),
});
export type SentryConfig = z.infer<typeof SentryConfigSchema>;

/**
 * Renderer/主进程/Worker 之间的唯一契约。
 * 所有通道在这里声明，未知通道在解析阶段就被拒绝。
 */
export const IpcRequestSchema = z.discriminatedUnion("ch", [
  z.object({ ch: z.literal("ping") }),

  z.object({
    ch: z.literal("issues.list"),
    args: z
      .object({
        projectId: z.string().optional(),
        status: z.string().optional(),
        statuses: z.array(z.string()).optional(),
        severity: SeveritySchema.optional(),
        q: z.string().optional(),
        limit: z.number().int().positive().max(500).default(200),
      })
      .default({}),
  }),

  z.object({
    ch: z.literal("issues.get"),
    args: z.object({ issueId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("issues.update"),
    args: z.object({
      issueId: z.string().min(1),
      title: z.string().trim().min(1).max(300).optional(),
      descriptionMd: z.string().max(100_000).optional(),
      severity: SeveritySchema.optional(),
      projectId: z.string().min(1).nullable().optional(),
      sourceUrl: z.string().max(2000).nullable().optional(),
      stackTrace: z.string().max(100_000).nullable().optional(),
    }),
  }),

  z.object({
    ch: z.literal("issues.delete"),
    args: z.object({ issueId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("issues.bindProject"),
    args: z.object({
      issueId: z.string().min(1),
      projectId: z.string().min(1).nullable(),
    }),
  }),

  z.object({ ch: z.literal("issues.stats") }),

  z.object({
    ch: z.literal("projects.dataSource.get"),
    args: z.object({ projectId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("projects.dataSource.update"),
    args: z.object({
      projectId: z.string().min(1),
      enabled: z.boolean(),
      config: SentryConfigSchema,
      pollMs: z.number().int().min(60_000).max(3_600_000).optional(),
    }),
  }),

  z.object({
    ch: z.literal("projects.dataSource.test"),
    args: z.object({
      projectId: z.string().min(1).optional(),
      config: SentryConfigSchema,
    }),
  }),

  z.object({
    ch: z.literal("projects.dataSource.syncNow"),
    args: z.object({ projectId: z.string().min(1) }),
  }),

  z.object({ ch: z.literal("projects.list") }),

  z.object({
    ch: z.literal("projects.health"),
    args: z.object({ id: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("projects.register"),
    args: z.object({
      name: z.string().min(1),
      path: z.string().min(1),
      defaultBranch: z.string().min(1).optional(),
      commands: CommandsSchema.optional(),
      allowBash: z.boolean().optional(),
      allowNetwork: z.boolean().optional(),
      useWorktree: z.boolean().optional(),
      autoSummary: z.boolean().optional(),
      ...AutoFixFields,
    }),
  }),

  z.object({
    ch: z.literal("projects.update"),
    args: z.object({
      id: z.string().min(1),
      name: z.string().min(1).optional(),
      defaultBranch: z.string().min(1).optional(),
      enabled: z.boolean().optional(),
      commands: CommandsSchema.optional(),
      allowBash: z.boolean().optional(),
      allowNetwork: z.boolean().optional(),
      useWorktree: z.boolean().optional(),
      autoSummary: z.boolean().optional(),
      ...AutoFixFields,
    }),
  }),

  z.object({
    ch: z.literal("projects.delete"),
    args: z.object({ id: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("tasks.enqueue"),
    args: z.object({
      issueId: z.string().min(1),
      projectId: z.string().min(1).optional(),
    }),
  }),

  z.object({
    ch: z.literal("tasks.list"),
    args: z
      .object({
        issueId: z.string().optional(),
        limit: z.number().int().positive().max(500).default(200),
      })
      .default({}),
  }),

  z.object({
    ch: z.literal("tasks.get"),
    args: z.object({ taskId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("tasks.workspace"),
    args: z.object({ taskId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("tasks.cancel"),
    args: z.object({ taskId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("tasks.mergeTargets"),
    args: z.object({ taskId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("tasks.merge"),
    args: z.object({
      taskId: z.string().min(1),
      targetBranch: z.string().trim().min(1).max(200),
      removeWorktree: z.boolean().default(true),
    }),
  }),

  z.object({
    ch: z.literal("tasks.approvePlan"),
    args: z.object({
      taskId: z.string().min(1),
      approvalId: z.string().min(1),
      comment: z.string().max(20_000).optional(),
      patch: z.record(z.unknown()).optional(),
    }),
  }),

  z.object({
    ch: z.literal("tasks.rejectPlan"),
    args: z.object({
      taskId: z.string().min(1),
      approvalId: z.string().min(1),
      reason: z.string(),
    }),
  }),

  z.object({
    ch: z.literal("knowledge.list"),
    args: z
      .object({
        projectId: z.string().min(1).optional(),
        status: KnowledgeStatusSchema.optional(),
      })
      .default({}),
  }),

  z.object({
    ch: z.literal("knowledge.get"),
    args: z.object({ id: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("knowledge.forTask"),
    args: z.object({ taskId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("knowledge.generate"),
    args: z.object({ taskId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("knowledge.update"),
    args: z.object({
      id: z.string().min(1),
      title: z.string().trim().min(1).max(300).optional(),
      summary: z.string().max(500).optional(),
      contentMd: z.string().max(200_000).optional(),
    }),
  }),

  z.object({
    ch: z.literal("knowledge.setStatus"),
    args: z.object({
      id: z.string().min(1),
      status: KnowledgeStatusSchema,
    }),
  }),

  z.object({
    ch: z.literal("knowledge.delete"),
    args: z.object({ id: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("knowledge.consolidate"),
    args: z.object({ projectId: z.string().min(1) }),
  }),

  z.object({
    ch: z.literal("knowledge.create"),
    args: z.object({
      id: z.string().min(1).max(120).optional(),
      projectId: z.string().min(1),
      title: z.string().trim().min(1).max(300),
      summary: z.string().max(500).default(""),
      contentMd: z.string().max(200_000),
      status: z.enum(["draft", "approved"]).default("draft"),
    }),
  }),

  z.object({
    ch: z.literal("events.since"),
    args: z.object({
      taskId: z.string().min(1),
      sinceId: z.number().int().nonnegative().default(0),
    }),
  }),

  z.object({ ch: z.literal("settings.get") }),

  z.object({
    ch: z.literal("settings.update"),
    args: z.object({ patch: z.record(z.string(), z.string()) }),
  }),

  z.object({ ch: z.literal("agent.status") }),

  z.object({ ch: z.literal("demo.remove") }),

  z.object({ ch: z.literal("app.info") }),

  z.object({
    ch: z.literal("app.pickDirectory"),
    args: z.object({ defaultPath: z.string().optional() }).default({}),
  }),

  z.object({ ch: z.literal("updates.check") }),

  z.object({ ch: z.literal("app.pendingIssue") }),

  z.object({
    ch: z.literal("app.revealWorktree"),
    args: z.object({ taskId: z.string().min(1) }),
  }),
]);

export type IpcRequest = z.infer<typeof IpcRequestSchema>;

export type IpcResult<T = unknown> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export interface TaskEvent {
  id: number;
  taskId: string;
  ts: number;
  kind: string;
  level: string;
  payload: string | null;
}

export type TaskNotificationKind =
  | "plan_review"
  | "completed"
  | "failed"
  | "autofix_blocked";

export interface TaskNotification {
  kind: TaskNotificationKind;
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
