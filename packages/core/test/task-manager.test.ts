import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { openDb, TaskRepo, StepRepo } from "@devpilot/db";
import { ApprovalRepo, LogRepo } from "@devpilot/db";
import { createTaskManager } from "../src/task-manager.ts";
import type { MemoryProjection } from "../src/ports.ts";

const NOW = 1_760_000_000_000;

const validPlan = {
  summary: "fix null deref",
  rootCause: {
    statement: "user may be null",
    evidence: [{ file: "src/a.ts", line: 12, why: "no guard" }],
    confidence: "high" as const,
  },
  files: [{ path: "src/a.ts", reason: "add guard" }],
  steps: [{ order: 1, description: "add null check" }],
  testPlan: ["npm test"],
  risks: ["none"],
};

function setup(
  options: {
    heartbeatMs?: number;
    agentDelayMs?: number;
    useWorktree?: boolean;
    allowBash?: boolean;
    allowNetwork?: boolean;
    autoFixRequireApproval?: boolean;
    autoFixMinConfidence?: string;
    autoSummary?: boolean;
    memory?: MemoryProjection | null;
    memoryThrows?: boolean;
    memoryReads?: string[];
  } = {},
) {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/repo-p1', 'main', 0, 0);
    INSERT INTO connectors (id, type, name, config_enc, created_at)
      VALUES ('c1', 'sentry', 'sentry', x'00', 0);
    INSERT INTO issues
      (id, connector_id, external_id, title, description_md, severity, source_status,
       content_hash, first_seen_at, last_seen_at, created_at, updated_at)
      VALUES
      ('i1', 'c1', 'e1', 'boom', 'desc', 'high', 'open', 'h1', 0, 0, 0, 0),
      ('i2', 'c1', 'e2', 'bang', 'desc', 'low',  'open', 'h2', 0, 0, 0, 0);
  `);

  const worktreeRoot = mkdtempSync(join(tmpdir(), "devpilot-wt-"));

  const calls = {
    createWorktree: [] as Array<{
      branch: string;
      destPath: string;
      baseRef: string;
    }>,
    runAgent: [] as Array<{
      phase: string;
      cwd: string;
      prompt: string;
      permissions?: { allowBash: boolean; allowNetwork: boolean };
      limits: { maxTurns: number; maxBudgetUsd: number; timeoutMs: number };
      readableDirs?: string[];
    }>,
    enqueued: [] as string[],
    commands: [] as string[],
    collectPatch: [] as Array<{ baseTree: string; path: string }>,
    commitAll: [] as string[],
  };
  const state = {
    exitCode: 0,
    agentSubtype: "success",
    agentStructured: validPlan as unknown,
  };

  const git = {
    inspectWorktree: async (path: string) =>
      existsSync(path)
        ? {
            state: "complete" as const,
            output: { branch: "devpilot/x", head: "sha" },
          }
        : { state: "absent" as const },
    createWorktree: async (input: {
      destPath: string;
      branch: string;
      baseRef: string;
    }) => {
      calls.createWorktree.push({
        branch: input.branch,
        destPath: input.destPath,
        baseRef: input.baseRef,
      });
      mkdirSync(input.destPath, { recursive: true });
      return {
        path: input.destPath,
        branch: input.branch,
        baseCommit: "sha",
      };
    },
    captureWorktreeTree: async () => "BASE_TREE",
    commitAll: async (_path: string, message: string) => {
      calls.commitAll.push(message);
      return "sha";
    },
    collectPatch: async (path: string, baseTree: string) => {
      calls.collectPatch.push({ baseTree, path });
      return {
        patch: "diff --git a/src/a.ts b/src/a.ts\n+fix",
        stat: "1 file changed",
      };
    },
  };

  const agent = {
    runAgent: async (
      req: {
        phase: string;
        cwd: string;
        prompt: string;
        permissions?: { allowBash: boolean; allowNetwork: boolean };
        limits: { maxTurns: number; maxBudgetUsd: number; timeoutMs: number };
        readableDirs?: string[];
      },
      onEvent?: (event: { kind: string; payload: unknown }) => unknown,
    ) => {
      calls.runAgent.push({
        phase: req.phase,
        cwd: req.cwd,
        prompt: req.prompt,
        permissions: req.permissions,
        limits: req.limits,
        readableDirs: req.readableDirs,
      });
      for (const filePath of options.memoryReads ?? []) {
        await onEvent?.({
          kind: "tool_use",
          payload: { name: "Read", input: { file_path: filePath } },
        });
      }
      if (options.agentDelayMs) {
        await new Promise((r) => setTimeout(r, options.agentDelayMs));
      }
      return {
        sessionId: "s1",
        subtype: state.agentSubtype,
        structured: state.agentStructured,
        costUsd: 0.01,
      };
    },
  };

  const commands = {
    run: async (name: string) => {
      calls.commands.push(name);
      return { exitCode: state.exitCode, output: name };
    },
  };

  const projects = {
    get: async (id: string) => ({
      id,
      path: "/tmp/repo-p1",
      defaultBranch: "main",
      allowBash: options.allowBash ?? true,
      allowNetwork: options.allowNetwork ?? true,
      useWorktree: options.useWorktree ?? true,
      autoFix: true,
      autoFixRequireApproval: options.autoFixRequireApproval ?? true,
      autoFixMinConfidence: options.autoFixMinConfidence ?? "medium",
      autoSummary: options.autoSummary ?? false,
    }),
  };
  const issues = {
    get: async (id: string) => ({ id, title: "boom", descriptionMd: "desc" }),
  };

  const tasks = new TaskRepo(d);
  const steps = new StepRepo(d);
  const approvals = new ApprovalRepo(d);
  const logs = new LogRepo(d);
  const notifications: Array<{
    kind: string;
    taskId: string;
    issueId: string;
    issueTitle: string;
  }> = [];

  const tm = createTaskManager({
    tasks,
    steps,
    approvals,
    logs,
    notifier: {
      notify: async (input) => {
        notifications.push(input);
      },
    },
    projects,
    issues,
    git: git as never,
    agent: agent as never,
    commands,
    postmortems: {
      enqueue: async (taskId) => {
        calls.enqueued.push(taskId);
      },
    },
    memory: {
      materialize: async () => {
        if (options.memoryThrows) throw new Error("disk full");
        return options.memory ?? null;
      },
    },
    now: () => NOW,
    newId: (() => {
      let n = 0;
      return () => `a${++n}`;
    })(),
    workerId: "W1",
    worktreeRoot,
    heartbeatMs: options.heartbeatMs,
  });

  return {
    tm,
    tasks,
    steps,
    approvals,
    notifications,
    calls,
    state,
    worktreeRoot,
    sqlite: d.sqlite,
  };
}

async function toPlanReview(tm: ReturnType<typeof setup>["tm"]) {
  const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
  await tm.runOnce(task.id);
  await tm.runOnce(task.id);
  return task.id;
}

describe("task manager", () => {
  it("walks QUEUED -> PREPARING -> PLAN_REVIEW and stops for approval", async () => {
    const { tm, tasks } = setup();
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });

    await tm.runOnce(task.id);
    expect((await tasks.get(task.id))!.status).toBe("PREPARING");

    await tm.runOnce(task.id);
    expect((await tasks.get(task.id))!.status).toBe("PLAN_REVIEW");
  });

  it("emits a plan_review notification when the plan is ready", async () => {
    const { tm, notifications } = setup();
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });

    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect(notifications).toEqual([
      {
        kind: "plan_review",
        taskId: task.id,
        issueId: "i1",
        issueTitle: "boom",
      },
    ]);
  });

  it("does not recreate the worktree when the directory already exists", async () => {
    const { tm, tasks, calls, worktreeRoot } = setup();
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    mkdirSync(join(worktreeRoot, task.id), { recursive: true });

    await tm.runOnce(task.id);

    expect(calls.createWorktree).toHaveLength(0);
    expect((await tasks.get(task.id))!.status).toBe("PLAN_REVIEW");
  });

  it("approving the plan moves the task to EXECUTING", async () => {
    const { tm, tasks, approvals } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);

    await tm.approvePlan(taskId, approval!.id);

    expect((await tasks.get(taskId))!.status).toBe("EXECUTING");
  });

  it("normalizes top-level confidence into rootCause", async () => {
    const { tm, approvals, state } = setup();
    state.agentStructured = {
      ...validPlan,
      confidence: "high",
      rootCause: {
        statement: validPlan.rootCause.statement,
        evidence: validPlan.rootCause.evidence,
      },
    };

    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    const payload = JSON.parse(approval!.payload);

    expect(payload.rootCause.confidence).toBe("high");
    expect(payload.confidence).toBeUndefined();
  });

  it("accepts a valid structured plan from an error_max_turns result", async () => {
    const { tm, tasks, state } = setup();
    state.agentSubtype = "error_max_turns";

    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    const after = (await tasks.get(task.id))!;
    expect(after.status).toBe("PLAN_REVIEW");
    expect(after.costUsd).toBeCloseTo(0.01);
  });

  it("passes project permissions to the agent", async () => {
    const { tm, calls } = setup({
      useWorktree: false,
      allowBash: false,
      allowNetwork: false,
    });

    await toPlanReview(tm);

    expect(calls.runAgent[0]?.permissions).toEqual({
      allowBash: false,
      allowNetwork: false,
    });
  });

  it("runs directly in the project when worktree mode is disabled", async () => {
    const { tm, tasks, approvals, calls } = setup({ useWorktree: false });
    const taskId = await toPlanReview(tm);

    expect(calls.createWorktree).toHaveLength(0);
    expect(calls.runAgent.every((call) => call.cwd === "/tmp/repo-p1")).toBe(
      true,
    );

    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);
    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("COMPLETED");
    expect(calls.createWorktree).toHaveLength(0);
    expect(calls.collectPatch.at(-1)?.path).toBe("/tmp/repo-p1");
  });

  it("commits agent changes to the task branch on completion", async () => {
    const { tm, tasks, approvals, calls } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);

    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("COMPLETED");
    expect(calls.commitAll).toHaveLength(1);
    expect(calls.commitAll[0]).toContain(taskId.slice(0, 8));
  });

  it("does not commit when running directly in the project", async () => {
    const { tm, tasks, approvals, calls } = setup({ useWorktree: false });
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);

    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("COMPLETED");
    expect(calls.commitAll).toHaveLength(0);
  });

  it("rejects verification when the command fails, and retries once", async () => {
    const { tm, tasks, approvals, state } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);

    state.exitCode = 1;
    await tm.runOnce(taskId);

    const task = (await tasks.get(taskId))!;
    expect(task.status).toBe("EXECUTING");
    expect(task.attempt).toBe(1);
  });

  it("resumes a task left in PLANNING after a crash", async () => {
    const { tm, tasks, sqlite } = setup();
    const taskId = await toPlanReview(tm);
    sqlite.prepare("UPDATE agent_tasks SET status = 'PLANNING' WHERE id = ?").run(taskId);

    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("PLAN_REVIEW");
  });

  it("finishes a task left in VERIFYING after a crash", async () => {
    const { tm, tasks, approvals, sqlite, state } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);
    sqlite
      .prepare("UPDATE agent_tasks SET status = 'VERIFYING', step = 'VERIFY_TESTS' WHERE id = ?")
      .run(taskId);
    sqlite
      .prepare(
        `INSERT INTO task_step_runs
           (id, task_id, step, attempt, status, input_hash, lease_owner, lease_generation, output, started_at)
         VALUES ('r-base', ?, 'BASELINE_TESTS', 1, 'done', 'h', 'W1', 0, '{"baseTree":"BASE_TREE"}', ?)`,
      )
      .run(taskId, NOW);
    state.exitCode = 0;

    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("COMPLETED");
  });

  it("replans after the plan is rejected", async () => {
    const { tm, tasks, approvals, calls } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.rejectPlan(taskId, approval!.id, "not the root cause");
    expect((await tasks.get(taskId))!.status).toBe("PLANNING");

    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("PLAN_REVIEW");
    const replanPrompt = calls.runAgent.at(-1)!.prompt;
    expect(replanPrompt).toContain("上一版方案");
    expect(replanPrompt).toContain("fix null deref");
    expect(replanPrompt).toContain("not the root cause");
  });

  it("completes approval when the decision was written but the status was not moved", async () => {
    const { tm, tasks, approvals } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await approvals.decide(approval!.id, "approved");

    const result = await tm.approvePlan(taskId, approval!.id);

    expect(result.ok).toBe(true);
    expect((await tasks.get(taskId))!.status).toBe("EXECUTING");
  });

  it("uses the pre-execution baseline tree when collecting the patch", async () => {
    const { tm, tasks, approvals, calls, sqlite } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);

    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("COMPLETED");
    expect(calls.collectPatch[0]?.baseTree).toBe("BASE_TREE");
    const row = sqlite
      .prepare(
        "SELECT output FROM task_step_runs WHERE task_id = ? AND step = 'COLLECT_DIFF' AND status = 'done'",
      )
      .get(taskId) as { output: string } | undefined;
    expect(row?.output).toContain("+fix");
  });

  it("does not complete when the agent session itself failed", async () => {
    const { tm, tasks, approvals, state } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);
    state.agentSubtype = "error_during_execution";
    state.exitCode = 0;

    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).not.toBe("COMPLETED");
  });

  it("renews the lease while a long step is running", async () => {
    const { tm, tasks } = setup({ heartbeatMs: 5, agentDelayMs: 40 });
    const renew = vi.spyOn(tasks, "renewLease");

    await toPlanReview(tm);

    expect(renew.mock.calls.length).toBeGreaterThan(0);
  });

  it("gives two concurrent tasks on the same project distinct branches", async () => {
    const { tm, calls } = setup();
    const t1 = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    const t2 = await tm.enqueue({ issueId: "i2", projectId: "p1" });

    await Promise.all([tm.runOnce(t1.id), tm.runOnce(t2.id)]);
    await Promise.all([tm.runOnce(t1.id), tm.runOnce(t2.id)]);

    const branches = calls.createWorktree.map((c) => c.branch);
    expect(new Set(branches).size).toBe(2);
  });

  it("creates the worktree from the task base commit when present", async () => {
    const { tm, calls } = setup();
    const task = await tm.enqueue({
      issueId: "i1",
      projectId: "p1",
      origin: "auto",
      baseCommit: "abc1234",
    });

    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect(calls.createWorktree[0]?.baseRef).toBe("abc1234");
  });

  it("persists the resolved base commit for manual worktree tasks", async () => {
    const { tm, tasks } = setup();
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });

    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.baseCommit).toBe("sha");
  });

  it("auto-approves a confident autofix plan without a review notification", async () => {
    const { tm, tasks, approvals, notifications } = setup({
      autoFixRequireApproval: false,
      autoFixMinConfidence: "medium",
    });
    const task = await tm.enqueue({
      issueId: "i1",
      projectId: "p1",
      origin: "auto",
      baseCommit: "abc1234",
    });

    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("EXECUTING");
    const approval = (await approvals.listForTask(task.id))[0]!;
    expect(approval.status).toBe("approved");
    expect(approval.decidedBy).toBe("auto");
    expect(notifications.map((n) => n.kind)).not.toContain("plan_review");
  });

  it("keeps a low-confidence autofix plan for human review", async () => {
    const { tm, tasks, notifications, state } = setup({
      autoFixRequireApproval: false,
      autoFixMinConfidence: "medium",
    });
    const task = await tm.enqueue({
      issueId: "i1",
      projectId: "p1",
      origin: "auto",
      baseCommit: "abc1234",
    });
    state.agentStructured = {
      ...validPlan,
      rootCause: { ...validPlan.rootCause, confidence: "low" as const },
    };

    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("PLAN_REVIEW");
    expect(notifications.map((n) => n.kind)).toContain("plan_review");
  });

  it("never auto-approves a manual task", async () => {
    const { tm, tasks } = setup({ autoFixRequireApproval: false });

    const taskId = await toPlanReview(tm);

    expect((await tasks.get(taskId))!.status).toBe("PLAN_REVIEW");
  });

  it("sets a single execution attempt for autofix tasks", async () => {
    const { tm, tasks } = setup();
    const task = await tm.enqueue({
      issueId: "i1",
      projectId: "p1",
      origin: "auto",
    });

    expect((await tasks.get(task.id))!.maxAttempts).toBe(0);
  });

  it("does not retry execution for an autofix task that fails verification", async () => {
    const { tm, tasks, calls, state } = setup({
      autoFixRequireApproval: false,
    });
    const task = await tm.enqueue({
      issueId: "i1",
      projectId: "p1",
      origin: "auto",
      baseCommit: "abc1234",
    });
    state.exitCode = 1;

    await tm.runOnce(task.id);
    await tm.runOnce(task.id);
    expect((await tasks.get(task.id))!.status).toBe("EXECUTING");

    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("FAILED");
    expect(calls.runAgent.filter((call) => call.phase === "execute")).toHaveLength(1);
  });

  it("records the prompts sent to the model", async () => {
    const { tm, approvals, sqlite } = setup();
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);
    await tm.runOnce(taskId);

    const rows = sqlite
      .prepare(
        "SELECT payload FROM task_logs WHERE task_id = ? AND kind = 'prompt' ORDER BY id ASC",
      )
      .all(taskId) as Array<{ payload: string }>;
    const phases = rows.map(
      (row) => (JSON.parse(row.payload) as { phase: string }).phase,
    );
    expect(phases).toEqual(["plan", "execute"]);
    expect(JSON.parse(rows[0]!.payload).prompt).toContain("问题：boom");
    expect(JSON.parse(rows[1]!.payload).prompt).toContain("修复计划");
  });

  it("fails a blocked plan instead of entering review", async () => {
    const { tm, tasks, approvals, state, sqlite } = setup();
    state.agentStructured = {
      ...validPlan,
      blocked: { reason: "missing expected behavior", needed: ["product decision"] },
    };
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("FAILED");
    expect((await approvals.listForTask(task.id)).length).toBe(0);
    const row = sqlite
      .prepare(
        "SELECT payload FROM task_logs WHERE task_id = ? AND kind = 'error'",
      )
      .get(task.id) as { payload: string } | undefined;
    expect(JSON.parse(row!.payload)).toMatchObject({
      code: "PLAN_BLOCKED",
      reason: "missing expected behavior",
    });
  });

  it("fails even when the blocked reason is empty", async () => {
    const { tm, tasks, state } = setup();
    state.agentStructured = {
      ...validPlan,
      blocked: { reason: " ", needed: ["product decision"] },
    };
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("FAILED");
  });

  it("keeps a high-impact assumption for human review", async () => {
    const { tm, tasks, state } = setup({ autoFixRequireApproval: false });
    state.agentStructured = {
      ...validPlan,
      assumptions: [
        { statement: "only web calls it", ifWrong: "mobile breaks", impact: "high" },
      ],
    };
    const task = await tm.enqueue({
      issueId: "i1",
      projectId: "p1",
      origin: "auto",
      baseCommit: "abc1234",
    });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("PLAN_REVIEW");
  });

  it("auto-approves a no-change plan even with a high-impact assumption", async () => {
    const { tm, tasks, state } = setup({ autoFixRequireApproval: false });
    state.agentStructured = {
      ...validPlan,
      files: [],
      steps: [],
      assumptions: [
        { statement: "only web calls it", ifWrong: "mobile breaks", impact: "high" },
      ],
    };
    const task = await tm.enqueue({
      issueId: "i1",
      projectId: "p1",
      origin: "auto",
      baseCommit: "abc1234",
    });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("EXECUTING");
  });

  it("auto-approves a low-impact assumption", async () => {
    const { tm, tasks, state } = setup({ autoFixRequireApproval: false });
    state.agentStructured = {
      ...validPlan,
      assumptions: [
        { statement: "only web calls it", ifWrong: "log noise", impact: "low" },
      ],
    };
    const task = await tm.enqueue({
      issueId: "i1",
      projectId: "p1",
      origin: "auto",
      baseCommit: "abc1234",
    });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("EXECUTING");
  });

  it("enqueues a postmortem after a manual task completes", async () => {
    const { tm, tasks, approvals, calls } = setup({ autoSummary: true });
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);
    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("COMPLETED");
    expect(calls.enqueued).toEqual([taskId]);
  });

  it("does not enqueue when the project has auto summary off", async () => {
    const { tm, tasks, approvals, calls } = setup({ autoSummary: false });
    const taskId = await toPlanReview(tm);
    const approval = await approvals.getPending(taskId);
    await tm.approvePlan(taskId, approval!.id);
    await tm.runOnce(taskId);

    expect((await tasks.get(taskId))!.status).toBe("COMPLETED");
    expect(calls.enqueued).toEqual([]);
  });

  it("injects the memory index into the plan prompt and raises the budget", async () => {
    const memory = {
      dir: "/tmp/memory/p1",
      indexText:
        "## 主题记忆\n- topics/topic_1.md | 登录 401 | 涉及 src/auth.ts | 刷新未加锁\n",
      entries: [
        {
          id: "topic_1",
          kind: "topic" as const,
          fileName: "topics/topic_1.md",
          title: "登录 401",
          summary: "刷新未加锁",
          tags: ["src/auth.ts"],
          pinned: false,
        },
      ],
    };
    const { tm, calls } = setup({ memory });
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);
    const plan = calls.runAgent.find((call) => call.phase === "plan")!;
    expect(plan.prompt).toContain("项目记忆");
    expect(plan.prompt).toContain("topics/topic_1.md");
    expect(plan.prompt).toContain("最多读 3 篇");
    expect(plan.readableDirs).toEqual(["/tmp/memory/p1"]);
    expect(plan.limits).toMatchObject({ maxTurns: 20, maxBudgetUsd: 1 });
  });

  it("snapshots the postmortems the plan agent actually read", async () => {
    const memory = {
      dir: "/tmp/memory/p1",
      indexText: "## 最近复盘\n- postmortems/pm_2.md | 导出超时\n",
      entries: [
        {
          id: "pm_1",
          kind: "postmortem" as const,
          fileName: "postmortems/pm_1.md",
          title: "登录 401",
          summary: "刷新未加锁",
          tags: ["src/auth.ts"],
          pinned: false,
        },
        {
          id: "pm_2",
          kind: "postmortem" as const,
          fileName: "postmortems/pm_2.md",
          title: "导出超时",
          summary: "流式写入",
          tags: ["src/export.ts"],
          pinned: false,
        },
      ],
    };
    const { tm, sqlite } = setup({
      memory,
      memoryReads: ["/tmp/memory/p1/postmortems/pm_2.md"],
    });
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    const row = sqlite
      .prepare(
        "SELECT payload FROM task_logs WHERE task_id = ? AND kind = 'memory_refs'",
      )
      .get(task.id) as { payload: string } | undefined;
    expect(row).toBeDefined();
    expect(JSON.parse(row!.payload).docs).toEqual([
      {
        id: "pm_2",
        kind: "postmortem",
        fileName: "postmortems/pm_2.md",
        title: "导出超时",
        summary: "流式写入",
        tags: ["src/export.ts"],
        pinned: false,
        read: true,
      },
      {
        id: "pm_1",
        kind: "postmortem",
        fileName: "postmortems/pm_1.md",
        title: "登录 401",
        summary: "刷新未加锁",
        tags: ["src/auth.ts"],
        pinned: false,
        read: false,
      },
    ]);
  });

  it("still snapshots the index when the plan read no memory file", async () => {
    const memory = {
      dir: "/tmp/memory/p1",
      indexText: "## 最近复盘\n- postmortems/pm_1.md | 登录 401\n",
      entries: [
        {
          id: "pm_1",
          kind: "postmortem" as const,
          fileName: "postmortems/pm_1.md",
          title: "登录 401",
          summary: "刷新未加锁",
          tags: [],
          pinned: false,
        },
      ],
    };
    const { tm, sqlite } = setup({
      memory,
      memoryReads: ["/tmp/repo-p1/src/a.ts"],
    });
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    const row = sqlite
      .prepare(
        "SELECT payload FROM task_logs WHERE task_id = ? AND kind = 'memory_refs'",
      )
      .get(task.id) as { payload: string } | undefined;
    expect(JSON.parse(row!.payload).docs).toEqual([
      {
        id: "pm_1",
        kind: "postmortem",
        fileName: "postmortems/pm_1.md",
        title: "登录 401",
        summary: "刷新未加锁",
        tags: [],
        pinned: false,
        read: false,
      },
    ]);
  });

  it("injects the prebuilt MEMORY.md content verbatim", async () => {
    const indexText = `# 项目记忆\n\n## 主题记忆\n- topics/topic_1.md | 登录 | 涉及 src/auth.ts | 并发刷新\n`;
    const { tm, calls } = setup({
      memory: {
        dir: "/tmp/memory/p1",
        indexText,
        entries: [
          {
            id: "topic_1",
            kind: "topic" as const,
            fileName: "topics/topic_1.md",
            title: "登录",
            summary: "并发刷新",
            tags: ["src/auth.ts"],
            pinned: false,
          },
        ],
      },
    });
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    const prompt = calls.runAgent.find((call) => call.phase === "plan")!.prompt;
    expect(prompt).toContain(indexText.trim());
    expect(prompt.length).toBeLessThan(5_000);
  });

  it("continues planning when the memory projection fails", async () => {
    const { tm, tasks, calls } = setup({ memoryThrows: true });
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);

    expect((await tasks.get(task.id))!.status).toBe("PLAN_REVIEW");
    const plan = calls.runAgent.find((call) => call.phase === "plan")!;
    expect(plan.prompt).not.toContain("项目错题本");
    expect(plan.readableDirs).toBeUndefined();
  });

  it("keeps the original budget and prompt when there is no memory", async () => {
    const { tm, calls } = setup({ memory: null });
    const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
    await tm.runOnce(task.id);
    await tm.runOnce(task.id);
    const plan = calls.runAgent.find((call) => call.phase === "plan")!;
    expect(plan.prompt).not.toContain("项目错题本");
    expect(plan.readableDirs).toBeUndefined();
    expect(plan.limits).toMatchObject({ maxTurns: 16, maxBudgetUsd: 0.75 });
  });
});
