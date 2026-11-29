import { randomUUID } from "node:crypto";
import type { DbHandle, PostmortemJobRepo } from "@devpilot/db";
import type { KnowledgeDocInput, KnowledgeStore } from "@devpilot/knowledge";

export interface KnowledgeRpcDeps {
  db: DbHandle;
  store: KnowledgeStore;
  jobs: PostmortemJobRepo;
  schedule(): void;
  /** 写穿该项目的内存投影（防抖由调用方实现） */
  refresh(projectId: string): void;
  /** 用户手动触发的主题整理 */
  consolidate(projectId: string): void;
  /** 新复盘确认后按阈值决定是否自动整理 */
  maybeConsolidate(projectId: string): void;
  now(): number;
}

type KnowledgeStatus = KnowledgeDocInput["status"];

export function createKnowledgeRpc(deps: KnowledgeRpcDeps) {
  function jobView(taskId: string) {
    const job = deps.jobs.getForTask(taskId);
    return job
      ? { state: job.state, attempts: job.attempts, error: job.error }
      : null;
  }

  return {
    list: async (args: {
      projectId?: string;
      status?: KnowledgeStatus;
    }) => deps.store.list(args),

    get: async (args: { id: string }) => {
      const doc = deps.store.get(args.id);
      if (!doc) return null;
      return doc.kind === "topic"
        ? { ...doc, sources: deps.store.getSources(doc.id) }
        : doc;
    },

    forTask: async (args: { taskId: string }) => ({
      doc: deps.store.forTask(args.taskId),
      job: jobView(args.taskId),
    }),

    generate: async (args: { taskId: string }) => {
      const row = deps.db.sqlite
        .prepare("SELECT status FROM agent_tasks WHERE id = ?")
        .get(args.taskId) as { status: string } | undefined;
      if (!row || row.status !== "COMPLETED") return { queued: false };
      if (deps.store.forTask(args.taskId)) return { queued: false };

      const existing = deps.jobs.getForTask(args.taskId);
      if (existing) {
        if (existing.state === "failed" || existing.state === "done") {
          deps.jobs.retry(args.taskId, deps.now());
          deps.schedule();
          return { queued: true };
        }
        return { queued: true };
      }

      const inserted = deps.jobs.enqueue(args.taskId, deps.now());
      if (inserted) deps.schedule();
      return { queued: true };
    },

    update: async (args: {
      id: string;
      title?: string;
      summary?: string;
      contentMd?: string;
    }) => {
      const projectId = deps.store.get(args.id)?.projectId ?? null;
      const ok = deps.store.updateDoc(
        args.id,
        {
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.summary !== undefined ? { summary: args.summary } : {}),
          ...(args.contentMd !== undefined
            ? { contentMd: args.contentMd }
            : {}),
        },
        deps.now(),
      );
      if (ok && projectId) deps.refresh(projectId);
      return { ok };
    },

    setStatus: async (args: { id: string; status: KnowledgeStatus }) => {
      const doc = deps.store.get(args.id);
      const projectId = doc?.projectId ?? null;
      const ok =
        doc?.kind === "topic"
          ? args.status === "approved"
            ? deps.store.approveTopic(args.id, deps.now())
            : args.status === "archived"
              ? deps.store.unmergeTopic(args.id, deps.now())
              : deps.store.setStatus(args.id, args.status, deps.now())
          : deps.store.setStatus(args.id, args.status, deps.now());
      if (ok && projectId) {
        deps.refresh(projectId);
        if (doc?.kind === "postmortem" && args.status === "approved") {
          deps.maybeConsolidate(projectId);
        }
      }
      return { ok };
    },

    consolidate: async (args: { projectId: string }) => {
      deps.consolidate(args.projectId);
      return { queued: true };
    },

    create: async (args: {
      id?: string;
      projectId: string;
      title: string;
      summary: string;
      contentMd: string;
      status: "draft" | "approved";
    }) => {
      const project = deps.db.sqlite
        .prepare("SELECT id FROM projects WHERE id = ?")
        .get(args.projectId);
      if (!project) throw new Error("PROJECT_NOT_FOUND");
      const id = args.id ?? `pm_manual_${randomUUID()}`;
      await deps.store.save(
        {
          id,
          projectId: args.projectId,
          title: args.title,
          summary: args.summary,
          contentMd: args.contentMd,
          kind: "postmortem",
          status: args.status,
          tags: [],
          rootCauseConfidence: "suspected",
        },
        deps.now(),
      );
      deps.refresh(args.projectId);
      return { id };
    },

    remove: async (args: { id: string }) => {
      const doc = deps.store.get(args.id);
      const projectId = doc?.projectId ?? null;
      if (doc?.kind === "topic") deps.store.unmergeTopic(args.id, deps.now());
      const ok = deps.store.delete(args.id);
      if (ok && projectId) deps.refresh(projectId);
      return { ok };
    },
  };
}
