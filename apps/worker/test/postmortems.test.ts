import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  ApprovalRepo,
  PostmortemJobRepo,
  StepRepo,
  TaskRepo,
  openDb,
} from "@devpilot/db";
import { KnowledgeStore } from "@devpilot/knowledge";
import { createPostmortemRunner } from "../src/postmortems.ts";

const NOW = 1_760_000_000_000;

const ANALYSIS = {
  title: "空指针修复",
  summary: "加空守卫",
  rootCause: "user 可能为空",
  finalSolution: "在入口加守卫",
  lessons: ["先查调用方"],
  wrongApproaches: [
    { version: 1, approach: "全局 try/catch", whyRejected: "掩盖问题" },
  ],
  codeChanges: [{ path: "src/a.ts", change: "加守卫", reason: "防空" }],
  verification: "基线失败、修改后通过",
};

function setup(options: { invalid?: boolean; useWorktree?: boolean } = {}) {
  const d = openDb(":memory:");
  const worktreeRoot = mkdtempSync(join(tmpdir(), "pm-wt-"));
  d.sqlite.exec(`
    INSERT INTO projects
      (id, name, path, default_branch, use_worktree, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/p1', 'main', ${options.useWorktree ? 1 : 0}, 0, 0);
    INSERT INTO connectors (id, type, name, config_enc, created_at)
      VALUES ('c1', 'sentry', 'sentry', x'00', 0);
    INSERT INTO issues
      (id, connector_id, external_id, title, description_md, severity, source_status,
       content_hash, first_seen_at, last_seen_at, created_at, updated_at)
      VALUES ('i1', 'c1', 'e1', 'boom', 'desc', 'high', 'open', 'h1', 0, 0, 0, 0);
    INSERT INTO agent_tasks
      (id, issue_id, project_id, status, plan_json, attempt, created_at, updated_at)
      VALUES ('t1', 'i1', 'p1', 'COMPLETED',
        '{"summary":"最终方案","rootCause":{"statement":"空指针"},"steps":[{"order":1,"description":"加守卫"}]}',
        1, 0, 0);
    INSERT INTO task_step_runs
      (id, task_id, step, attempt, status, input_hash, lease_owner, lease_generation, output, started_at, finished_at)
      VALUES
      ('r1', 't1', 'COLLECT_DIFF', 1, 'done', 'h1', 'W', 1,
       '{"patch":"diff --git a/src/a.ts b/src/a.ts\\n+fix","stat":" src/a.ts | 2 +-"}', 0, 0),
      ('r2', 't1', 'BASELINE_TESTS', 1, 'done', 'h2', 'W', 1,
       '{"baseTree":"T","exitCode":1,"output":"baseline fail","durationMs":10}', 0, 0),
      ('r3', 't1', 'VERIFY_TESTS', 2, 'done', 'h3', 'W', 1,
       '{"exitCode":0,"output":"ok","durationMs":12}', 0, 0),
      ('r4', 't1', 'VERIFY_TESTS', 1, 'done', 'h4', 'W', 1,
       '{"exitCode":1,"output":"verify fail","durationMs":11}', 0, 0);
    INSERT INTO approvals
      (id, task_id, gate, payload_hash, payload, status, requested_at, comment)
      VALUES ('a1', 't1', 'plan', 'ph1', '{"summary":"方案一"}', 'rejected', 1, '太粗暴');
  `);

  const jobs = new PostmortemJobRepo(d);
  const knowledge = new KnowledgeStore(d);
  const tasks = new TaskRepo(d);
  const steps = new StepRepo(d);
  const approvals = new ApprovalRepo(d);
  const agentCalls: Array<{ phase: string; cwd: string; prompt: string }> = [];
  const events: Array<Record<string, unknown>> = [];
  const addCostCalls: Array<{ taskId: string; costUsd: number }> = [];
  const logs: Array<{ taskId: string; kind: string }> = [];

  const runner = createPostmortemRunner({
    db: d,
    jobs,
    knowledge,
    tasks,
    steps,
    approvals,
    worktreeRoot,
    now: () => NOW,
    addCost: (taskId, costUsd) => {
      addCostCalls.push({ taskId, costUsd });
    },
    log: async (taskId, kind) => {
      logs.push({ taskId, kind });
    },
    emit: (event) => {
      events.push(event as unknown as Record<string, unknown>);
    },
    runAgent: (async (req: { phase: string; cwd: string; prompt: string }) => {
      agentCalls.push({ phase: req.phase, cwd: req.cwd, prompt: req.prompt });
      return {
        sessionId: "s1",
        subtype: "success",
        structured: options.invalid ? { title: "x" } : ANALYSIS,
        costUsd: 0.02,
      };
    }) as never,
  });

  return {
    d,
    runner,
    jobs,
    knowledge,
    agentCalls,
    events,
    addCostCalls,
    logs,
    worktreeRoot,
  };
}

describe("postmortem runner", () => {
  it("creates one draft from facts and finishes the job", async () => {
    const { runner, jobs, knowledge, agentCalls, events } = setup();
    jobs.enqueue("t1", NOW);

    expect(await runner.runOnce()).toBe(true);

    const doc = knowledge.forTask("t1")!;
    expect(doc.status).toBe("draft");
    expect(doc.id).toBe("pm_t1");
    expect(doc.contentMd).toContain("+fix");
    expect(doc.tags).toEqual(["src/a.ts"]);
    expect(doc.rootCauseConfidence).toBe("verified");
    expect(jobs.getForTask("t1")?.state).toBe("done");
    expect(agentCalls[0]?.phase).toBe("summary");
    expect(events.at(-1)).toMatchObject({
      type: "postmortem_changed",
      state: "done",
    });
  });

  it("skips without writing when a document already exists", async () => {
    const { runner, jobs, knowledge, agentCalls, addCostCalls } = setup();
    await knowledge.save(
      {
        id: "pm_t1",
        projectId: "p1",
        issueId: "i1",
        taskId: "t1",
        title: "已有",
        summary: "已有",
        contentMd: "已有",
        kind: "postmortem",
        status: "approved",
        tags: [],
        rootCauseConfidence: "suspected",
      },
      NOW,
    );
    jobs.enqueue("t1", NOW);

    expect(await runner.runOnce()).toBe(true);
    expect(jobs.getForTask("t1")?.state).toBe("done");
    expect(agentCalls).toHaveLength(0);
    expect(addCostCalls).toHaveLength(0);
    expect(knowledge.forTask("t1")?.contentMd).toBe("已有");
  });

  it("marks the job failed and keeps no document when analysis is invalid", async () => {
    const { runner, jobs, knowledge, events, logs } = setup({ invalid: true });
    jobs.enqueue("t1", NOW);

    expect(await runner.runOnce()).toBe(true);

    expect(jobs.getForTask("t1")?.state).toBe("failed");
    expect(knowledge.forTask("t1")).toBeNull();
    expect(logs.at(-1)?.kind).toBe("postmortem_failed");
    expect(events.at(-1)).toMatchObject({ state: "failed" });
  });

  it("falls back to the project path when the worktree is gone", async () => {
    const { runner, jobs, agentCalls } = setup({ useWorktree: true });
    jobs.enqueue("t1", NOW);

    await runner.runOnce();

    expect(agentCalls[0]?.cwd).toBe("/tmp/p1");
    expect(agentCalls[0]?.prompt).toContain("可能已不含本次改动");
  });
});
