import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AgentRunRequest, AgentRunResult } from "@devpilot/agent";
import { compactPlan, formatStackForPrompt } from "@devpilot/core";
import type { DbHandle } from "@devpilot/db";
import type {
  ApprovalRepo,
  PostmortemJobRepo,
  StepRepo,
  TaskRepo,
} from "@devpilot/db";
import {
  buildPostmortemPrompt,
  deriveConfidenceFromExits,
  parsePostmortemAnalysis,
  PostmortemAnalysisSchema,
  renderPostmortemMd,
  tagsFromDiffStat,
} from "@devpilot/knowledge";
import type {
  KnowledgeStore,
  PostmortemFacts,
  PostmortemRun,
} from "@devpilot/knowledge";

export interface PostmortemChangedEvent {
  type: "postmortem_changed";
  taskId: string;
  issueId: string;
  projectId: string;
  state: string;
}

export interface PostmortemRunnerDeps {
  db: DbHandle;
  jobs: PostmortemJobRepo;
  knowledge: KnowledgeStore;
  tasks: TaskRepo;
  steps: StepRepo;
  approvals: ApprovalRepo;
  runAgent: (
    req: AgentRunRequest,
    onEvent: (event: { kind: string; payload: unknown }) => unknown,
  ) => Promise<AgentRunResult>;
  addCost(taskId: string, costUsd: number): void;
  worktreeRoot: string;
  now(): number;
  log(taskId: string, kind: string, payload: unknown): Promise<void>;
  emit(event: PostmortemChangedEvent): void;
}

const PATCH_FACT_LIMIT = 39_500;
const FAILED_OUTPUT_LIMIT = 8_000;

function parseJson(output: string | null | undefined): Record<string, unknown> | null {
  if (!output) return null;
  try {
    const parsed = JSON.parse(output) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function runFrom(
  output: string | null | undefined,
  attempt: number,
): PostmortemRun | null {
  const parsed = parseJson(output);
  if (!parsed) return null;
  return {
    attempt,
    exitCode: Number(parsed.exitCode ?? 0),
    output: String(parsed.output ?? ""),
    durationMs: Number(parsed.durationMs ?? 0),
  };
}

export function createPostmortemRunner(deps: PostmortemRunnerDeps) {
  async function assembleFacts(
    taskId: string,
    issueId: string,
    projectId: string,
  ): Promise<PostmortemFacts> {
    const task = await deps.tasks.get(taskId);
    if (!task) throw new Error("TASK_NOT_FOUND");

    const issue = deps.db.sqlite
      .prepare(
        "SELECT title, description_md, source_url, stack_trace FROM issues WHERE id = ?",
      )
      .get(issueId) as Record<string, unknown> | undefined;
    if (!issue) throw new Error("ISSUE_NOT_FOUND");

    const approvals = await deps.approvals.listForTask(taskId);
    const plans = approvals.map((approval, index) => ({
      version: index + 1,
      status:
        approval.status === "approved"
          ? ("approved" as const)
          : approval.status === "rejected"
            ? ("rejected" as const)
            : ("pending" as const),
      requestedAt: approval.requestedAt,
      summaryText: compactPlan(approval.payload),
      comment: approval.comment,
    }));

    const diff = await deps.steps.getLatestDone(taskId, "COLLECT_DIFF");
    const diffParsed = parseJson(diff?.output);
    const patch = diffParsed
      ? {
          patch: String(diffParsed.patch ?? ""),
          stat: String(diffParsed.stat ?? ""),
        }
      : null;
    if (patch && patch.patch.length > PATCH_FACT_LIMIT) {
      patch.patch = `${patch.patch.slice(0, PATCH_FACT_LIMIT)}\n…（patch 已截断）`;
    }

    const baselineRaw = await deps.steps.getLatestDone(taskId, "BASELINE_TESTS");
    const verifyRaw = await deps.steps.getLatestDone(taskId, "VERIFY_TESTS");

    const verifyHistory = await deps.steps.listDone(taskId, "VERIFY_TESTS");
    const failedAttempts = verifyHistory
      .map((row) => runFrom(row.output, row.attempt))
      .filter((run): run is PostmortemRun => run !== null && run.exitCode !== 0)
      .slice(-2)
      .map((run) => ({
        ...run,
        output: run.output.slice(0, FAILED_OUTPUT_LIMIT),
      }));

    let finalPlan: PostmortemFacts["finalPlan"] = null;
    try {
      finalPlan = task.planJson
        ? (JSON.parse(task.planJson) as PostmortemFacts["finalPlan"])
        : null;
    } catch {
      finalPlan = null;
    }

    return {
      taskId,
      projectId,
      issueId,
      generatedAt: deps.now(),
      issue: {
        title: String(issue.title),
        descriptionMd: String(issue.description_md ?? ""),
        sourceUrl: issue.source_url ? String(issue.source_url) : null,
        stackText: formatStackForPrompt(
          issue.stack_trace ? String(issue.stack_trace) : null,
        ),
      },
      plans,
      finalPlan,
      patch,
      baseline: runFrom(baselineRaw?.output, 0),
      verify: runFrom(verifyRaw?.output, 0),
      failedAttempts,
      attempts: task.attempt,
    };
  }

  return {
    async runOnce(): Promise<boolean> {
      const job = deps.jobs.claimNext(deps.now());
      if (!job) return false;

      let issueId = "";
      let projectId = "";
      try {
        const task = await deps.tasks.get(job.taskId);
        if (!task) throw new Error("TASK_NOT_FOUND");
        issueId = task.issueId;
        projectId = task.projectId;

        if (task.status !== "COMPLETED") {
          deps.jobs.finish(job.id, deps.now());
          return true;
        }
        if (deps.knowledge.forTask(task.id)) {
          deps.jobs.finish(job.id, deps.now());
          return true;
        }

        const project = deps.db.sqlite
          .prepare("SELECT path, use_worktree FROM projects WHERE id = ?")
          .get(task.projectId) as
          | { path: string; use_worktree: number }
          | undefined;
        if (!project) throw new Error("PROJECT_NOT_FOUND");

        const facts = await assembleFacts(task.id, task.issueId, task.projectId);
        const worktreePath = join(deps.worktreeRoot, task.id);
        const useWorktree = project.use_worktree === 1;
        const worktreeMissing = useWorktree && !existsSync(worktreePath);
        const cwd = useWorktree && !worktreeMissing ? worktreePath : project.path;

        const summaryPrompt = buildPostmortemPrompt(facts, { worktreeMissing });
        await deps.log(task.id, "prompt", {
          phase: "summary",
          cwd,
          prompt: summaryPrompt,
        });
        const result = await deps.runAgent(
          {
            taskId: task.id,
            phase: "summary",
            cwd,
            prompt: summaryPrompt,
            limits: { maxTurns: 8, maxBudgetUsd: 0.5, timeoutMs: 5 * 60_000 },
            outputSchema: PostmortemAnalysisSchema,
          },
          async (event) => {
            await deps.log(task.id, event.kind, event.payload);
          },
        );

        deps.addCost(task.id, result.costUsd);

        const parsed = parsePostmortemAnalysis(result.structured, facts);
        if (!parsed.ok) throw new Error(`ANALYSIS_INVALID: ${parsed.error}`);

        const contentMd = renderPostmortemMd(facts, parsed.value);
        await deps.knowledge.save(
          {
            id: `pm_${task.id}`,
            projectId: task.projectId,
            issueId: task.issueId,
            taskId: task.id,
            title: parsed.value.title,
            summary: parsed.value.summary,
            contentMd,
            kind: "postmortem",
            status: "draft",
            tags: tagsFromDiffStat(facts.patch?.stat ?? ""),
            rootCauseConfidence: deriveConfidenceFromExits(
              facts.baseline?.exitCode ?? null,
              facts.verify?.exitCode ?? 1,
            ),
          },
          deps.now(),
        );

        deps.jobs.finish(job.id, deps.now());
        await deps.log(task.id, "postmortem_saved", {
          docId: `pm_${task.id}`,
        });
        deps.emit({
          type: "postmortem_changed",
          taskId: task.id,
          issueId: task.issueId,
          projectId: task.projectId,
          state: "done",
        });
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        deps.jobs.fail(job.id, message, deps.now());
        try {
          await deps.log(job.taskId, "postmortem_failed", { message });
        } catch {
          /* 日志失败不影响作业状态 */
        }
        deps.emit({
          type: "postmortem_changed",
          taskId: job.taskId,
          issueId,
          projectId,
          state: "failed",
        });
        return true;
      }
    },
  };
}
