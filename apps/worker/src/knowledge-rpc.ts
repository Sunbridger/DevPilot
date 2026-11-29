import type { DbHandle, PostmortemJobRepo } from "@devpilot/db";
import type { KnowledgeDocInput, KnowledgeStore } from "@devpilot/knowledge";

export interface KnowledgeRpcDeps {
  db: DbHandle;
  store: KnowledgeStore;
  jobs: PostmortemJobRepo;
  schedule(): void;
  /** 写穿该项目的内存投影（防抖由调用方实现） */
  refresh(projectId: string): void;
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

    get: async (args: { id: string }) => deps.store.get(args.id),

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
      const projectId = deps.store.get(args.id)?.projectId ?? null;
      const ok = deps.store.setStatus(args.id, args.status, deps.now());
      if (ok && projectId) deps.refresh(projectId);
      return { ok };
    },

    remove: async (args: { id: string }) => {
      const projectId = deps.store.get(args.id)?.projectId ?? null;
      const ok = deps.store.delete(args.id);
      if (ok && projectId) deps.refresh(projectId);
      return { ok };
    },
  };
}
