import { randomUUID } from "node:crypto";
import type { AgentRunRequest, AgentRunResult } from "@devpilot/agent";
import type { DbHandle, MemoryCompactionJobRepo } from "@devpilot/db";
import {
  buildConsolidationPrompt,
  MemoryTopicsSchema,
  parseConsolidationOutput,
} from "@devpilot/knowledge";
import type { KnowledgeStore } from "@devpilot/knowledge";

export interface MemoryCompactedEvent {
  type: "memory_compacted";
  projectId: string;
  state: "done" | "failed";
  topics: number;
}

export interface MemoryConsolidationDeps {
  db: DbHandle;
  jobs: MemoryCompactionJobRepo;
  knowledge: KnowledgeStore;
  runAgent: (
    req: AgentRunRequest,
    onEvent: (event: { kind: string; payload: unknown }) => unknown,
  ) => Promise<AgentRunResult>;
  now(): number;
  emit(event: MemoryCompactedEvent): void;
}

export function createMemoryConsolidationRunner(
  deps: MemoryConsolidationDeps,
) {
  return {
    async runOnce(): Promise<boolean> {
      const job = deps.jobs.claimNext(deps.now());
      if (!job) return false;
      try {
        const project = deps.db.sqlite
          .prepare("SELECT path FROM projects WHERE id = ?")
          .get(job.projectId) as { path: string } | undefined;
        if (!project) throw new Error("PROJECT_NOT_FOUND");

        const sources = deps.knowledge
          .listUnmergedPostmortems(job.projectId, 20)
          .map((doc) => ({
            id: doc.id,
            title: doc.title,
            summary: doc.summary,
            tags: doc.tags,
            contentMd: doc.contentMd,
          }));
        if (sources.length < 3) {
          deps.jobs.finish(job.id, deps.now());
          return true;
        }

        const result = await deps.runAgent(
          {
            taskId: `memory:${job.projectId}`,
            phase: "summary",
            cwd: project.path,
            prompt: buildConsolidationPrompt(sources),
            limits: { maxTurns: 8, maxBudgetUsd: 0.5, timeoutMs: 5 * 60_000 },
            outputSchema: MemoryTopicsSchema,
          },
          () => ({}),
        );

        const parsed = parseConsolidationOutput(
          result.structured,
          new Set(sources.map((source) => source.id)),
        );
        if (!parsed.ok) throw new Error(`CONSOLIDATION_INVALID: ${parsed.error}`);

        for (const topic of parsed.topics) {
          await deps.knowledge.save(
            {
              id: `topic_${randomUUID()}`,
              projectId: job.projectId,
              title: topic.title,
              summary: topic.summary,
              contentMd: topic.contentMd,
              kind: "topic",
              status: "draft",
              tags: topic.tags,
              rootCauseConfidence: "suspected",
              sourceIds: topic.sourceIds,
            },
            deps.now(),
          );
        }

        deps.jobs.finish(job.id, deps.now());
        deps.emit({
          type: "memory_compacted",
          projectId: job.projectId,
          state: "done",
          topics: parsed.topics.length,
        });
        return true;
      } catch (err) {
        deps.jobs.fail(
          job.id,
          err instanceof Error ? err.message : String(err),
          deps.now(),
        );
        deps.emit({
          type: "memory_compacted",
          projectId: job.projectId,
          state: "failed",
          topics: 0,
        });
        return true;
      }
    },
  };
}
