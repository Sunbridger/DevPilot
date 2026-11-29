# 修复复盘与项目错题本 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每次修复成功后生成可编辑的复盘草稿，用户确认后进入项目错题本，并在后续修复的规划阶段按需注入。

**Architecture:** 复盘生成走独立的 `postmortem_jobs` 作业队列，由 worker 的独立轮询执行，不阻塞任务 tick；事实由代码从 DB 拼装，第三个只读 Agent 只写叙述段。approved 复盘在规划前物化为只读 `.md`，Plan prompt 只给索引，Agent 用 Read 按需查阅。

**Tech Stack:** Electron 33 + React 18 + TypeScript strict + SQLite（better-sqlite3 + Drizzle）+ `@anthropic-ai/claude-agent-sdk@0.3.332` + Vitest（必须在 Electron Node 中运行）。

**Spec:** `docs/superpowers/specs/2026-11-29-fix-postmortem-memory-design.html`

## Global Constraints

- 测试一律 `npm test -- <path>`；不要用 `npx vitest`（better-sqlite3 按 Electron ABI 编译）。
- `packages/core` 不得 import electron / drizzle / fs；新增能力通过端口注入。
- 不改任务状态机：`TRANSITIONS` 与 `COMPLETED` 终态语义不变。
- 仅 `COMPLETED` 任务生成复盘；任务失败或取消不能留下草稿。
- 复盘草稿为 `draft`；只有 `approved` 进入物化与 Plan 注入；`archived` 不注入。
- 新增 IPC 通道必须同步：`packages/shared/src/ipc.ts`、`apps/worker/src/bootstrap.ts`（或注册的 handler 模块）、renderer `lib/types.ts`。
- renderer 组件测试文件头必须写 `// @vitest-environment jsdom`。
- workspace 包导出 TS 源码；构建时不得 externalize workspace 包。
- 所有时间戳为 epoch ms INTEGER。
- 复盘 Agent 只读，工具面 Read/Grep/Glob；Plan 阶段放行的内存目录只读。
- 提交信息用 `feat(postmortem): ...` / `fix(postmortem): ...` 前缀。

## Review Focus

以下 5 类输入/故障最容易在真实使用中出问题，每个都在对应任务里有测试：

1. **重复生成**：生成按钮或自动入队被触发两次时，必须只有一份文档、一个作业；唯一索引与幂等入队兜底。
2. **作业运行中崩溃**：`running` 作业租约过期后被接管，不能产生重复文档，也不能覆盖用户已编辑的文档。
3. **Agent 输出不合法**：必填字段缺失时整份作废、作业 `failed`、任务不受影响；不能落下半成品草稿。
4. **worktree 已回收**：合并后 worktree 被删，作业必须回退项目路径继续生成；两者都不可用才失败。
5. **没有可注入的复盘**：项目没有 approved 文档时，Plan prompt 不出现错题本段落，预算保持 16 turns / $0.75；draft 与 archived 永远不进入索引。

---

### Task 1: 数据库迁移与作业仓储

**Files:**
- Create: `packages/db/src/migrations/0012_postmortem.sql`
- Create: `packages/db/src/repositories/postmortem-jobs.ts`
- Modify: `packages/db/src/schema.ts`（新增 `postmortemJobs` 表定义）
- Modify: `packages/db/src/schema-projects.ts`（`autoSummary`）
- Modify: `packages/db/src/repositories/projects.ts`（读写 `auto_summary`）
- Modify: `packages/db/src/index.ts`（导出 `PostmortemJobRepo` 与类型）
- Modify: `apps/worker/src/projects-rpc.ts`（`autoSummary` 读写）
- Test: `packages/db/test/postmortem-jobs.test.ts`

**Interfaces:**
- Produces:
  - `PostmortemJobState = "pending" | "running" | "done" | "failed"`
  - `interface PostmortemJob { id: string; taskId: string; state: PostmortemJobState; attempts: number; error: string | null; leaseUntil: number | null; createdAt: number; updatedAt: number }`
  - `class PostmortemJobRepo`：`enqueue(taskId, now?): boolean`、`retry(taskId, now?): boolean`、`claimNext(now?, leaseMs?): PostmortemJob | null`、`finish(id, now?)`、`fail(id, error, now?)`、`getForTask(taskId): PostmortemJob | null`
  - `ProjectRow.autoSummary?: boolean`；`ProjectListRow.autoSummary: boolean`；`ProjectUpdateArgs.autoSummary?: boolean`

- [ ] **Step 1: 写失败测试**

```ts
// packages/db/test/postmortem-jobs.test.ts
import { describe, it, expect } from "vitest";
import { openDb, PostmortemJobRepo, ProjectRepo } from "@devpilot/db";

const NOW = 1_760_000_000_000;

function seed() {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/p1', 'main', 0, 0);
    INSERT INTO connectors (id, type, name, config_enc, created_at)
      VALUES ('c1', 'sentry', 'sentry', x'00', 0);
    INSERT INTO issues
      (id, connector_id, external_id, title, description_md, severity, source_status,
       content_hash, first_seen_at, last_seen_at, created_at, updated_at)
      VALUES ('i1', 'c1', 'e1', 'boom', 'desc', 'high', 'open', 'h1', 0, 0, 0, 0);
    INSERT INTO agent_tasks (id, issue_id, project_id, status, created_at, updated_at)
      VALUES ('t1', 'i1', 'p1', 'COMPLETED', 0, 0),
             ('t2', 'i1', 'p1', 'COMPLETED', 0, 0);
  `);
  return d;
}

describe("postmortem jobs", () => {
  it("enqueues once per task and keeps retry separate", () => {
    const repo = new PostmortemJobRepo(seed());
    expect(repo.enqueue("t1", NOW)).toBe(true);
    expect(repo.enqueue("t1", NOW)).toBe(false);
    expect(repo.getForTask("t1")?.state).toBe("pending");
  });

  it("claims one job, counts attempts, and reclaims a stale running job", () => {
    const repo = new PostmortemJobRepo(seed());
    repo.enqueue("t1", NOW);
    const first = repo.claimNext(NOW, 60_000);
    expect(first?.taskId).toBe("t1");
    expect(first?.state).toBe("running");
    expect(first?.attempts).toBe(1);
    expect(repo.claimNext(NOW + 1, 60_000)).toBeNull();
    const reclaimed = repo.claimNext(NOW + 61_000, 60_000);
    expect(reclaimed?.taskId).toBe("t1");
    expect(reclaimed?.attempts).toBe(2);
  });

  it("retries only failed jobs and cascades on task delete", () => {
    const d = seed();
    const repo = new PostmortemJobRepo(d);
    repo.enqueue("t1", NOW);
    const job = repo.claimNext(NOW)!;
    repo.fail(job.id, "boom", NOW);
    expect(repo.retry("t1", NOW)).toBe(true);
    repo.claimNext(NOW)!;
    expect(repo.retry("t1", NOW)).toBe(false);
    d.sqlite.prepare("DELETE FROM agent_tasks WHERE id = 't1'").run();
    expect(repo.getForTask("t1")).toBeNull();
  });
});

describe("project auto summary flag", () => {
  it("round-trips through ProjectRepo", async () => {
    const d = openDb(":memory:");
    const repo = new ProjectRepo(d);
    await repo.insert({
      id: "p1", name: "proj", path: "/tmp/p1", defaultBranch: "main",
      commands: {}, autoSummary: true, createdAt: NOW,
    });
    expect((await repo.get("p1"))?.autoSummary).toBe(1);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/db/test/postmortem-jobs.test.ts`
Expected: FAIL（`PostmortemJobRepo` 未导出 / 表不存在）

- [ ] **Step 3: 实现**

迁移 SQL：

```sql
ALTER TABLE projects ADD COLUMN auto_summary INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_task_postmortem
  ON knowledge_documents(task_id)
  WHERE task_id IS NOT NULL AND kind = 'postmortem';

CREATE TABLE IF NOT EXISTS postmortem_jobs (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL UNIQUE REFERENCES agent_tasks(id) ON DELETE CASCADE,
  state       TEXT NOT NULL DEFAULT 'pending',
  attempts    INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  lease_until INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pm_jobs_state
  ON postmortem_jobs(state, created_at);
```

`claimNext` 用单条 `UPDATE ... RETURNING` 完成抢占：

```sql
UPDATE postmortem_jobs
   SET state = 'running', attempts = attempts + 1, lease_until = ?, updated_at = ?
 WHERE id = (
   SELECT id FROM postmortem_jobs
    WHERE state = 'pending' OR (state = 'running' AND lease_until < ?)
    ORDER BY created_at LIMIT 1
 )
 RETURNING id, task_id, state, attempts, error, lease_until, created_at, updated_at
```

`enqueue` 用 `INSERT ... ON CONFLICT(task_id) DO NOTHING`，返回 `changes === 1`。
`retry` 只把 `state='failed'` 改回 `pending`，清空 `error` 与 `lease_until`。
`fail` 写 `state='failed', error=?, lease_until=NULL`。

`ProjectRepo.insert` 的列与值都补 `auto_summary`；`get()` 返回 drizzle 行，schema 增加 `autoSummary: integer("auto_summary").notNull().default(0)`。
`projects-rpc.ts` 的 `ProjectUpdateArgs`、`ProjectListRow`、`updateProject` 的 `COALESCE` 与 `listProjects` 的 SELECT/映射都补 `autoSummary`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/db/test/postmortem-jobs.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/db apps/worker/src/projects-rpc.ts
git commit -m "feat(postmortem): add job queue and project auto summary flag"
```

---

### Task 2: 知识库读取与编辑 API

**Files:**
- Modify: `packages/knowledge/src/store.ts`
- Modify: `packages/knowledge/src/index.ts`
- Test: `packages/knowledge/test/store.test.ts`

**Interfaces:**
- Produces:
  - `interface KnowledgeDoc extends KnowledgeDocInput { issueId: string | null; taskId: string | null; projectId: string | null; projectName: string | null; issueTitle: string | null; createdAt: number; updatedAt: number }`
  - `interface KnowledgeListRow { id: string; title: string; summary: string | null; status: "draft" | "approved" | "archived"; projectId: string | null; projectName: string | null; issueId: string | null; issueTitle: string | null; taskId: string | null; rootCauseConfidence: "verified" | "suspected"; tags: string[]; createdAt: number; updatedAt: number }`
  - `KnowledgeStore.get(id): KnowledgeDoc | null`
  - `KnowledgeStore.forTask(taskId): KnowledgeDoc | null`
  - `KnowledgeStore.list(input: { projectId?: string; status?: KnowledgeDocInput["status"] }): KnowledgeListRow[]`
  - `KnowledgeStore.listApproved(projectId: string, limit?: number): KnowledgeDoc[]`（`updated_at DESC`）
  - `KnowledgeStore.updateDoc(id, patch: { title?: string; summary?: string; contentMd?: string; tags?: string[] }, now?): boolean`
  - `KnowledgeStore.setStatus(id, status: KnowledgeDocInput["status"], now?): boolean`
  - `KnowledgeStore.delete(id): boolean`

- [ ] **Step 1: 写失败测试**

```ts
// packages/knowledge/test/store.test.ts
import { describe, it, expect } from "vitest";
import { openDb } from "@devpilot/db";
import { KnowledgeStore } from "../src/store.ts";

const NOW = 1_760_000_000_000;

function seed() {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'one', '/tmp/p1', 'main', 0, 0);
    INSERT INTO connectors (id, type, name, config_enc, created_at)
      VALUES ('c1', 'sentry', 'sentry', x'00', 0);
    INSERT INTO issues
      (id, connector_id, external_id, title, description_md, severity, source_status,
       content_hash, first_seen_at, last_seen_at, created_at, updated_at)
      VALUES ('i1', 'c1', 'e1', 'boom', 'desc', 'high', 'open', 'h1', 0, 0, 0, 0);
    INSERT INTO agent_tasks (id, issue_id, project_id, status, created_at, updated_at)
      VALUES ('t1', 'i1', 'p1', 'COMPLETED', 0, 0);
  `);
  return d;
}

const base = {
  projectId: "p1", issueId: "i1", taskId: "t1", kind: "postmortem",
  tags: ["src/a.ts"], rootCauseConfidence: "verified" as const,
};

describe("knowledge store", () => {
  it("reads by id and task, lists with filters", async () => {
    const store = new KnowledgeStore(seed());
    await store.save({ ...base, id: "k1", title: "a", summary: "sa", contentMd: "x", status: "approved" }, NOW);
    await store.save({ ...base, id: "k2", title: "b", summary: "sb", contentMd: "y", status: "draft" }, NOW + 1);

    expect(store.get("k1")?.tags).toEqual(["src/a.ts"]);
    expect(store.forTask("t1")?.id).toBe("k1");
    expect(store.list({ projectId: "p1" }).map((row) => row.id)).toEqual(["k2", "k1"]);
    expect(store.list({ projectId: "p1", status: "draft" }).map((row) => row.id)).toEqual(["k2"]);
    expect(store.list({ projectId: "p1" })[0]?.projectName).toBe("one");
    expect(store.listApproved("p1").map((row) => row.id)).toEqual(["k1"]);
  });

  it("updates fields, flips status, and deletes", async () => {
    const store = new KnowledgeStore(seed());
    await store.save({ ...base, id: "k1", title: "a", summary: "", contentMd: "x", status: "draft" }, NOW);

    expect(store.updateDoc("k1", { title: "edited", summary: "s", contentMd: "z", tags: ["src/b.ts"] }, NOW)).toBe(true);
    expect(store.get("k1")).toMatchObject({ title: "edited", contentMd: "z", tags: ["src/b.ts"] });
    expect(store.setStatus("k1", "approved", NOW)).toBe(true);
    expect(store.listApproved("p1")).toHaveLength(1);
    expect(store.delete("k1")).toBe(true);
    expect(store.get("k1")).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/knowledge/test/store.test.ts`
Expected: FAIL（方法不存在）

- [ ] **Step 3: 实现**

- 单行读取共用 `mapRow`，`get` / `forTask` 同样 LEFT JOIN projects 与 issues，返回 `projectName` / `issueTitle`；`tags` 从 JSON 解析、`summary` 保持 `null`。
- `list` 的 SQL：`SELECT d.*, p.name AS project_name, i.title AS issue_title FROM knowledge_documents d LEFT JOIN projects p ... LEFT JOIN issues i ... WHERE (? IS NULL OR d.project_id = ?) AND (? IS NULL OR d.status = ?) ORDER BY d.updated_at DESC`。
- `updateDoc` 动态拼接 SET，`tags` 用 `JSON.stringify`，始终写 `updated_at`；FTS 触发器负责同步。
- `setStatus`/`delete` 返回 `changes === 1`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/knowledge/test/store.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/knowledge
git commit -m "feat(postmortem): extend knowledge store for listing and editing"
```

---

### Task 3: 复盘事实包、Prompt 与 Markdown 渲染

**Files:**
- Modify: `packages/knowledge/src/postmortem.ts`
- Modify: `packages/knowledge/src/index.ts`
- Test: `packages/knowledge/test/postmortem-render.test.ts`

**Interfaces:**
- Produces:
  - `interface PostmortemPlanVersion { version: number; status: "pending" | "approved" | "rejected"; requestedAt: number; summaryText: string; comment: string | null }`
  - `interface PostmortemRun { attempt: number; exitCode: number; output: string; durationMs: number }`
  - `interface PostmortemFacts { taskId: string; projectId: string; issueId: string; generatedAt: number; issue: { title: string; descriptionMd: string; sourceUrl: string | null; stackText: string }; plans: PostmortemPlanVersion[]; finalPlan: { summary?: string; rootCause?: { statement?: string }; steps?: Array<{ order: number; description: string }> } | null; patch: { patch: string; stat: string } | null; baseline: PostmortemRun | null; verify: PostmortemRun | null; failedAttempts: PostmortemRun[]; attempts: number }`
  - `interface PostmortemAnalysis { title: string; summary: string; rootCause: string; finalSolution: string; lessons: string[]; wrongApproaches?: Array<{ version: number; approach: string; whyRejected: string }>; codeChanges?: Array<{ path: string; change: string; reason: string }>; verification?: string }`
  - `buildPostmortemPrompt(facts: PostmortemFacts): string`
  - `parsePostmortemAnalysis(structured: unknown, facts: PostmortemFacts): { ok: true; value: PostmortemAnalysis } | { ok: false; error: string }`
  - `renderPostmortemMd(facts: PostmortemFacts, analysis: PostmortemAnalysis): string`
  - `tagsFromDiffStat(stat: string): string[]`
  - `deriveConfidenceFromExits(baselineExitCode: number | null, afterExitCode: number): "verified" | "suspected"`
  - `PostmortemAnalysisSchema`（SDK `outputFormat.schema` 用）

- [ ] **Step 1: 写失败测试**

```ts
// packages/knowledge/test/postmortem-render.test.ts
import { describe, it, expect } from "vitest";
import {
  buildPostmortemPrompt,
  deriveConfidenceFromExits,
  parsePostmortemAnalysis,
  renderPostmortemMd,
  tagsFromDiffStat,
} from "../src/postmortem.ts";

const facts = {
  taskId: "t1", projectId: "p1", issueId: "i1", generatedAt: 1_760_000_000_000,
  issue: { title: "boom", descriptionMd: "desc", sourceUrl: "https://s/1", stackText: "at a.ts:1" },
  plans: [
    { version: 1, status: "rejected" as const, requestedAt: 1, summaryText: "方案一", comment: "太粗暴" },
    { version: 2, status: "approved" as const, requestedAt: 2, summaryText: "方案二", comment: null },
  ],
  finalPlan: { summary: "最终方案", rootCause: { statement: "空指针" }, steps: [{ order: 1, description: "加守卫" }] },
  patch: { patch: "diff --git a/src/a.ts b/src/a.ts\n+fix", stat: " src/a.ts | 2 +-" },
  baseline: { attempt: 1, exitCode: 1, output: "baseline fail", durationMs: 10 },
  verify: { attempt: 1, exitCode: 0, output: "ok", durationMs: 12 },
  failedAttempts: [{ attempt: 1, exitCode: 1, output: "verify fail", durationMs: 11 }],
  attempts: 1,
};

const analysis = {
  title: "空指针修复", summary: "加空守卫", rootCause: "user 可能为空",
  finalSolution: "在入口加守卫", lessons: ["先查调用方"],
  wrongApproaches: [{ version: 1, approach: "全局 try/catch", whyRejected: "掩盖问题" }],
  codeChanges: [{ path: "src/a.ts", change: "加守卫", reason: "防空" }],
  verification: "基线失败、修改后通过",
};

describe("postmortem rendering", () => {
  it("keeps facts verbatim and writes the narrative sections", () => {
    const md = renderPostmortemMd(facts, analysis);
    expect(md).toContain("## 问题");
    expect(md).toContain("方案一");
    expect(md).toContain("太粗暴");
    expect(md).toContain("verify fail");
    expect(md).toContain("src/a.ts | 2 +-");
    expect(md).toContain("在入口加守卫");
    expect(md).toContain("先查调用方");
  });

  it("omits optional analysis sections when absent", () => {
    const md = renderPostmortemMd(facts, { ...analysis, wrongApproaches: undefined, codeChanges: undefined, verification: undefined });
    expect(md).not.toContain("### 方案分析");
    expect(md).not.toContain("### 改动说明");
  });

  it("rejects missing required fields and filters unknown paths/versions", () => {
    expect(parsePostmortemAnalysis({ title: "x" }, facts).ok).toBe(false);
    const result = parsePostmortemAnalysis({
      ...analysis,
      wrongApproaches: [
        { version: 1, approach: "a", whyRejected: "b" },
        { version: 9, approach: "fake", whyRejected: "b" },
      ],
      codeChanges: [
        { path: "src/a.ts", change: "c", reason: "r" },
        { path: "src/evil.ts", change: "c", reason: "r" },
      ],
    }, facts);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.wrongApproaches).toHaveLength(1);
    expect(result.value.codeChanges?.map((item) => item.path)).toEqual(["src/a.ts"]);
  });

  it("truncates the patch and tags files from the stat", () => {
    const long = { ...facts, patch: { patch: "x".repeat(50_000), stat: " src/a.ts | 1 +\n src/b.ts | 2 +-\n 2 files changed" } };
    expect(renderPostmortemMd(long, analysis)).toContain("patch 已截断");
    expect(tagsFromDiffStat(long.patch.stat)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("prompt carries the rejection history and the no-invention rule", () => {
    const prompt = buildPostmortemPrompt(facts);
    expect(prompt).toContain("方案一");
    expect(prompt).toContain("太粗暴");
    expect(prompt).toContain("不得编造");
  });

  it("marks root cause verified only when baseline failed and after passed", () => {
    expect(deriveConfidenceFromExits(1, 0)).toBe("verified");
    expect(deriveConfidenceFromExits(0, 0)).toBe("suspected");
    expect(deriveConfidenceFromExits(null, 0)).toBe("suspected");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/knowledge/test/postmortem-render.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

- `PostmortemAnalysisSchema` 为 JSON Schema：`required: ["title","summary","rootCause","finalSolution","lessons"]`，`lessons` 1–4 条，`wrongApproaches`/`codeChanges`/`verification` 可选。
- `parsePostmortemAnalysis` 手工校验必填字段类型；`wrongApproaches` 的 `version` 必须存在于 `facts.plans`；`codeChanges.path` 必须在 `facts.patch.stat` 解析出的文件集合里；非法条目丢弃，不整份作废。
- `renderPostmortemMd` 固定段落：问题 / 根因 / 错误方案与失败尝试 / 最终方案 / 代码改动 / 自测结果 / 可复用经验 / 关联。事实段直接写 `summaryText`、评论、输出、stat；patch 超过 40k 截断并加「…（patch 已截断）」；可选分析缺失时省略对应子段。
- `tagsFromDiffStat` 按行取 `^\s*(.+?)\s+\|\s+` 的第一组，跳过 `files changed` 汇总行。
- `deriveConfidenceFromExits(baselineExitCode !== null && baselineExitCode !== 0 && afterExitCode === 0)`。
- `buildPostmortemPrompt` 包含完整事实包与「只依据事实、不得编造、wrongApproaches 只能来自驳回记录」。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/knowledge/test/postmortem-render.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/knowledge
git commit -m "feat(postmortem): render postmortem from facts and agent analysis"
```

---

### Task 4: Summary Agent 策略与多根目录守卫

**Files:**
- Modify: `packages/agent/src/types.ts`（`AgentPhase` 增加 `"summary"`；`AgentRunRequest.readableDirs?`）
- Modify: `packages/agent/src/policies.ts`（`buildSummaryOptions`；Plan 支持只读目录）
- Modify: `packages/agent/src/guards/path.ts`（`assertInsideAnyRoot`）
- Modify: `packages/agent/src/guards/hook.ts`（`GuardOptions.allowedRoots`）
- Modify: `packages/agent/src/runtime.ts`（summary 分支）
- Modify: `packages/agent/src/index.ts`（导出）
- Test: `packages/agent/test/policies.test.ts`、`packages/agent/test/hook.test.ts`

**Interfaces:**
- Produces:
  - `buildSummaryOptions(ctx: { cwd: string }): Options`
  - `buildPlanOptions({ cwd, readableDirs? })`
  - `assertInsideAnyRoot(roots: string[], target: string): Promise<void>`
  - `GuardOptions.allowedRoots?: string[]`
  - `AgentRunRequest.readableDirs?: string[]`

- [ ] **Step 1: 写失败测试**

在 `policies.test.ts` 追加：

```ts
it("gives the summary phase the same read-only tool surface as plan", () => {
  const o = buildSummaryOptions({ cwd: "/tmp/wt" });
  expect(o.tools).toEqual(["Read", "Grep", "Glob"]);
  expect(o.disallowedTools).toEqual(["Bash", "Write", "Edit", "NotebookEdit"]);
  expect(o.permissionMode).toBe("dontAsk");
});

it("lets plan read the memory directory without widening writes", () => {
  const o = buildPlanOptions({ cwd: "/tmp/wt", readableDirs: ["/tmp/memory"] });
  const settings = o.settings as any;
  expect(o.additionalDirectories).toEqual(["/tmp/memory"]);
  expect(settings.permissions.blockReadsExemptPaths).toEqual(["/tmp/memory"]);
  expect(settings.permissions.blockWritesOutsideWorkingDirectories).toBe(true);
  expect(settings.permissions.additionalDirectories).toBeUndefined();
});
```

在 `hook.test.ts` 追加（使用 `mkdtempSync` 建两个目录）：

```ts
it("allows reads under an explicit root but still denies other outsiders", async () => {
  const root = mkdtempSync(join(tmpdir(), "gu-root-"));
  const memory = mkdtempSync(join(tmpdir(), "gu-mem-"));
  const outside = mkdtempSync(join(tmpdir(), "gu-out-"));
  writeFileSync(join(memory, "a.md"), "x");
  writeFileSync(join(outside, "b.md"), "y");

  await expect(
    evaluateToolCall(
      { toolName: "Read", toolInput: { file_path: join(memory, "a.md") }, cwd: root },
      { allowedRoots: [memory] },
    ),
  ).resolves.toEqual({ decision: "allow" });

  const denied = await evaluateToolCall(
    { toolName: "Read", toolInput: { file_path: join(outside, "b.md") }, cwd: root },
    { allowedRoots: [memory] },
  );
  expect(denied.decision).toBe("deny");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/agent/test/policies.test.ts packages/agent/test/hook.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

- `buildSummaryOptions` 复用 Plan 的只读配置（`dontAsk`、Read/Grep/Glob、`maxTurns 8`、`maxBudgetUsd 0.5`），不接收可写目录。
- `buildPlanOptions`：`readableDirs` 非空时设置 `additionalDirectories` 与 `settings.permissions.blockReadsExemptPaths`，并把 `allowedRoots` 传给 `buildGuardHooks`；为空时输出与现在完全一致。
- `assertInsideAnyRoot`：对每个 root 尝试 `assertInsideWorktree`，任一通过即返回；全部失败抛 `PathEscapeError`（root 取第一个）。
- `evaluateToolCall` 的文件工具分支改为 `assertInsideAnyRoot([call.cwd, ...(options.allowedRoots ?? [])], path)`。
- `runtime.ts`：`req.phase === "summary"` 走 `buildSummaryOptions({ cwd: req.cwd })`；plan 走 `buildPlanOptions({ cwd, readableDirs: req.readableDirs })`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/agent/test/policies.test.ts packages/agent/test/hook.test.ts packages/agent/test/path-guard.test.ts`
Expected: PASS（原有 path-guard 测试不回归）

- [ ] **Step 5: Commit**

```bash
git add packages/agent
git commit -m "feat(postmortem): add summary agent policy and multi-root read guard"
```

---

### Task 5: TaskManager 接入入队与错题本索引

**Files:**
- Modify: `packages/core/src/ports.ts`
- Create: `packages/core/src/plan.ts`
- Modify: `packages/core/src/index.ts`
- Modify: `packages/core/src/task-manager.ts`
- Test: `packages/core/test/task-manager.test.ts`

**Interfaces:**
- Produces:
  - `compactPlan(payload: string): string`（从 task-manager 移出并导出）
  - `interface PostmortemEnqueuePort { enqueue(taskId: string): Promise<void> }`
  - `interface MemoryEntry { fileName: string; title: string; summary: string; tags: string[] }`
  - `interface MemoryProjection { dir: string; entries: MemoryEntry[] }`
  - `interface MemoryPort { materialize(projectId: string): Promise<MemoryProjection | null> }`
  - `TaskManagerDeps.postmortems?: PostmortemEnqueuePort`、`TaskManagerDeps.memory?: MemoryPort`
  - `ProjectView.autoSummary?: boolean`
  - `AgentPort.runAgent` 请求增加 `readableDirs?: string[]`

- [ ] **Step 1: 写失败测试**

在 `setup()` 的 options 增加 `autoSummary?: boolean` 与 `memory?: MemoryProjection | null`，并把 `autoSummary: options.autoSummary ?? false` 放进 fake project；新增 `calls.enqueued: string[]`。fake `runAgent` 的记录类型增加 `limits` 与 `readableDirs`，并在 push 时复制这两个字段。传给 manager：

```ts
postmortems: { enqueue: async (taskId) => { calls.enqueued.push(taskId); } },
memory: {
  materialize: async () => options.memory ?? null,
},
```

追加测试：

```ts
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
    entries: [{ fileName: "pm_1.md", title: "登录 401", summary: "刷新未加锁", tags: ["src/auth.ts"] }],
  };
  const { tm, calls } = setup({ memory });
  const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
  await tm.runOnce(task.id);
  const plan = calls.runAgent.find((c) => c.phase === "plan")!;
  expect(plan.prompt).toContain("项目错题本");
  expect(plan.prompt).toContain("pm_1.md");
  expect(plan.prompt).toContain("最多读 3 篇");
  expect(plan.readableDirs).toEqual(["/tmp/memory/p1"]);
  expect(plan.limits).toMatchObject({ maxTurns: 20, maxBudgetUsd: 1 });
});

it("keeps the original budget and prompt when there is no memory", async () => {
  const { tm, calls } = setup({ memory: null });
  const task = await tm.enqueue({ issueId: "i1", projectId: "p1" });
  await tm.runOnce(task.id);
  const plan = calls.runAgent.find((c) => c.phase === "plan")!;
  expect(plan.prompt).not.toContain("项目错题本");
  expect(plan.readableDirs).toBeUndefined();
  expect(plan.limits).toMatchObject({ maxTurns: 16, maxBudgetUsd: 0.75 });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/core/test/task-manager.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

- 新建 `plan.ts`，把现有 `compactPlan` 与常量原样移入；`task-manager.ts` 改为 import。
- `finishVerification` 在 `move(task, lease, "COMPLETED", "WRITE_REPORT")` 之后执行：
  ```ts
  if (project.autoSummary) {
    try {
      await deps.postmortems?.enqueue(task.id);
    } catch {
      await deps.logs.append(task.id, "postmortem_enqueue_failed", {}, deps.now());
    }
  }
  ```
- `runPlan` 开头：`const memory = (await deps.memory?.materialize(task.projectId)) ?? null;`
- `planPrompt(issue, feedback, previousPlan, memory)` 末尾追加索引段：标题、`涉及：tags.join(", ")`、`fileName`、一句规则（相关性判断、最多 3 篇、以当前代码为准）。
- Agent 请求增加 `readableDirs: memory ? [memory.dir] : undefined`，limits 在 `memory` 存在时用 `20 / 1.0`，否则保持 `16 / 0.75`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/core/test/task-manager.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(postmortem): enqueue after completion and inject memory index"
```

---

### Task 6: worker 内存投影（DB → 只读 .md）

**Files:**
- Create: `apps/worker/src/memory-files.ts`
- Test: `apps/worker/test/memory-files.test.ts`

**Interfaces:**
- Produces:
  - `createMemoryProjection(deps: { root: string; listApproved: (projectId: string, limit: number) => Promise<Array<{ id: string; title: string; summary: string | null; tags: string[]; contentMd: string }>> }): MemoryPort`
  - 目录结构：`<root>/<projectId>/<docId>.md`；方法返回 `{ dir, entries }`，无文档返回 `null`

- [ ] **Step 1: 写失败测试**

```ts
// apps/worker/test/memory-files.test.ts
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { createMemoryProjection } from "../src/memory-files.ts";

describe("memory projection", () => {
  it("writes approved docs atomically and removes stale files", async () => {
    const root = mkdtempSync(join(tmpdir(), "pm-mem-"));
    const dir = join(root, "p1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "stale.md"), "old");

    const projection = createMemoryProjection({
      root,
      listApproved: async () => [
        { id: "k1", title: "登录 401", summary: "刷新未加锁", tags: ["src/auth.ts"], contentMd: "# 复盘" },
      ],
    });
    const result = await projection.materialize("p1");

    expect(result?.dir).toBe(dir);
    expect(result?.entries).toEqual([
      { fileName: "k1.md", title: "登录 401", summary: "刷新未加锁", tags: ["src/auth.ts"] },
    ]);
    expect(readFileSync(join(dir, "k1.md"), "utf8")).toBe("# 复盘");
    expect(readdirSync(dir)).toEqual(["k1.md"]);
  });

  it("returns null and creates nothing when there is no approved doc", async () => {
    const root = mkdtempSync(join(tmpdir(), "pm-mem-"));
    const projection = createMemoryProjection({ root, listApproved: async () => [] });
    expect(await projection.materialize("p2")).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/worker/test/memory-files.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

- `mkdirSync(dir, { recursive: true })`；每个文档先写 `<id>.md.tmp` 再 `renameSync`。
- 清理：`readdirSync(dir).filter(name => name.endsWith(".md") && !keep.has(name))` 后 `rmSync`。
- 空列表直接返回 `null`，不创建目录。
- `entries` 顺序与 `listApproved` 返回顺序一致。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/worker/test/memory-files.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/memory-files.ts apps/worker/test/memory-files.test.ts
git commit -m "feat(postmortem): project approved memory to read-only markdown"
```

---

### Task 7: 复盘作业运行器

**Files:**
- Create: `apps/worker/src/postmortems.ts`
- Modify: `packages/db/src/repositories/steps.ts`（新增 `listDone`）
- Test: `apps/worker/test/postmortems.test.ts`
- Test: `packages/db/test/steps.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `PostmortemJobRepo`；Task 3 的 `buildPostmortemPrompt` / `parsePostmortemAnalysis` / `renderPostmortemMd` / `tagsFromDiffStat` / `deriveConfidenceFromExits`；Task 5 的 `compactPlan`。
- Produces:
  - `StepStore.listDone(taskId: string, step: TaskStep): Promise<Array<{ attempt: number; output: string }>>`（`attempt ASC`）
  - `interface PostmortemRunnerDeps { db: DbHandle; jobs: PostmortemJobRepo; knowledge: KnowledgeStore; tasks: TaskRepo; steps: StepRepo; approvals: ApprovalRepo; runAgent: typeof runAgent; addCost(taskId: string, costUsd: number): void; worktreeRoot: string; now(): number; log(taskId, kind, payload): Promise<void>; emit(event: { type: "postmortem_changed"; taskId: string; issueId: string; projectId: string; state: string }): void }`
  - `createPostmortemRunner(deps): { runOnce(): Promise<boolean> }`（返回是否处理了一条作业）

- [ ] **Step 1: 写失败测试**

用 `openDb(":memory:")` + 真仓储，fake `runAgent`。种子数据：project（`use_worktree=0`）、connector、issue、task `COMPLETED`、`COLLECT_DIFF` step run、`BASELINE_TESTS`、`VERIFY_TESTS`、一条 rejected approval。

```ts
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
  expect(events.at(-1)).toMatchObject({ type: "postmortem_changed", state: "done" });
});

it("skips without writing when a document already exists", async () => {
  // 预存 pm_t1 后 runOnce，tasks/addCost 不调用，作业 done
});

it("marks the job failed and keeps no document when analysis is invalid", async () => {
  // runAgent 返回 { title: "x" }，断言 job failed、knowledge.forTask null、事件 state failed
});

it("falls back to the project path when the worktree is gone", async () => {
  // use_worktree=1 且 worktreeRoot 下无目录，断言 agentCalls[0].cwd === "/tmp/p1"
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/worker/test/postmortems.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`runOnce`：

1. `const job = deps.jobs.claimNext(deps.now())`；无作业返回 `false`。
2. `try` 内：
   - 读 task；不存在或状态不是 `COMPLETED` → `jobs.finish`，返回 `true`。
   - `knowledge.forTask(task.id)` 已存在 → `jobs.finish`，返回 `true`。
   - 读 project 行（`path`, `use_worktree`）。
   - 拼 facts：issue（`title/description_md/source_url/stack_trace`）、approvals 的 plan 历史（`status` 映射 `pending/approved/rejected`，`summaryText = compactPlan(payload)`）、`finalPlan = JSON.parse(task.plan_json ?? "null")`、`COLLECT_DIFF` / `BASELINE_TESTS` / `VERIFY_TESTS` 的 `getLatestDone`、`VERIFY_TESTS` 的历史（`steps.listDone`）取最近 2 条失败并截断 8k。
   - patch 超 40k 截断。
   - cwd：`use_worktree && existsSync(join(worktreeRoot, task.id)) ? worktree : project.path`。
   - `runAgent({ taskId, phase: "summary", cwd, prompt: buildPostmortemPrompt(facts), limits: { maxTurns: 8, maxBudgetUsd: 0.5, timeoutMs: 300_000 }, outputSchema: PostmortemAnalysisSchema }, onEvent)`；事件追加到 task logs。
   - `addCost`；`parsePostmortemAnalysis` 失败则 throw。
   - `renderPostmortemMd` → `knowledge.save({ id: "pm_"+task.id, issueId, taskId, projectId, title, summary, contentMd, kind: "postmortem", status: "draft", tags: tagsFromDiffStat(stat), rootCauseConfidence: deriveConfidenceFromExits(...) })`。
   - `jobs.finish`；`log("postmortem_saved", { docId })`；`emit(... done)`。
3. `catch`：`jobs.fail(job.id, message)`；`log("postmortem_failed", { message })`；`emit(... failed)`；仍返回 `true`。

`StepRepo.listDone` 用 `SELECT attempt, output FROM task_step_runs WHERE task_id = ? AND step = ? AND status = 'done' ORDER BY attempt ASC`；在 `packages/db/test/steps.test.ts` 增加多 attempt 顺序与只取 done 的断言。

事实包里的堆栈文本用 `formatStackForPrompt`（从 `@devpilot/core` 导入）压缩后再放入 `issue.stackText`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/worker/test/postmortems.test.ts packages/db/test/steps.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/postmortems.ts apps/worker/test/postmortems.test.ts packages/db
git commit -m "feat(postmortem): run postmortem jobs and persist drafts"
```

---

### Task 8: worker 装配、复盘 RPC 与轮询

**Files:**
- Create: `apps/worker/src/knowledge-rpc.ts`
- Modify: `apps/worker/src/bootstrap.ts`
- Test: `apps/worker/test/knowledge-rpc.test.ts`

**Interfaces:**
- Produces:
  - `createKnowledgeRpc(deps: { db: DbHandle; store: KnowledgeStore; jobs: PostmortemJobRepo; schedule(): void; now(): number }): { list; get; forTask; generate; update; setStatus; remove }`（每个 handler 接收 worker RPC 已解析的 args）
  - 事件：`{ type: "postmortem_changed"; taskId; issueId; projectId; state }`

- [ ] **Step 1: 写失败测试**

```ts
it("queues only completed tasks without a document", async () => {
  // seeds: t1 COMPLETED 无文档、t2 EXECUTING、t3 COMPLETED 有 pm_t3
  expect(await rpc.generate({ taskId: "t2" })).toEqual({ queued: false });
  expect(await rpc.generate({ taskId: "t3" })).toEqual({ queued: false });
  expect(await rpc.generate({ taskId: "t1" })).toEqual({ queued: true });
  expect(jobs.getForTask("t1")?.state).toBe("pending");
  expect(scheduled).toBe(1);
});

it("retries a failed job and is idempotent while pending", async () => {
  jobs.enqueue("t1", NOW);
  const job = jobs.claimNext(NOW)!;
  jobs.fail(job.id, "boom", NOW);
  expect(await rpc.generate({ taskId: "t1" })).toEqual({ queued: true });
  expect(jobs.getForTask("t1")?.state).toBe("pending");
  expect(await rpc.generate({ taskId: "t1" })).toEqual({ queued: true });
  expect(jobs.getForTask("t1")?.state).toBe("pending");
});

it("returns doc and job state for a task", async () => {
  const result = await rpc.forTask({ taskId: "t1" });
  expect(result).toMatchObject({ doc: null, job: { state: "pending" } });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/worker/test/knowledge-rpc.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

- `knowledge-rpc.ts` 的 handler 都返回 renderer 需要的纯对象，不抛业务外的异常；`generate` 用 `SELECT status FROM agent_tasks WHERE id = ?` 校验 `COMPLETED`。
- `list` 直接走 `store.list`；`forTask` 返回 `{ doc, job }`（job 只含 `{ state, attempts, error }`）。
- `update` 调 `store.updateDoc`，`setStatus` 调 `store.setStatus`，`remove` 调 `store.delete`。
- bootstrap：
  - 新增 `memoryRoot = process.env.DEV_PILOT_MEMORY_ROOT ?? join(dirname(dbPath), "memory")`。
  - 实例化 `knowledgeStore`、`postmortemJobs`、`memoryProjection`、`postmortemRunner`。
  - manager deps 增加 `postmortems: { enqueue }` 与 `memory: memoryProjection`。
  - `projects.get` 的 SELECT 增加 `auto_summary`，映射 `autoSummary: Boolean(row.auto_summary)`。
  - `projects.register` / `projects.update` 接收并透传 `autoSummary`。
  - 独立轮询：
    ```ts
    let pmBusy = false;
    async function postmortemTick(): Promise<void> {
      if (pmBusy) return;
      pmBusy = true;
      try { await postmortemRunner.runOnce(); }
      catch (err) { process.stderr.write(`POSTMORTEM_TICK_FAILED ${String(err)}\n`); }
      finally { pmBusy = false; }
    }
    setInterval(() => void postmortemTick(), 5_000);
    ```
  - `enqueue` 包装器在插入成功后 `void postmortemTick()`。
  - 注册 RPC：`knowledge.list/get/forTask/generate/update/setStatus/delete`，全部由 `createKnowledgeRpc` 提供。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/worker/test/knowledge-rpc.test.ts apps/worker/test/projects-rpc.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/worker
git commit -m "feat(postmortem): wire postmortem jobs, rpc and polling"
```

---

### Task 9: IPC 契约与 renderer 类型

**Files:**
- Modify: `packages/shared/src/ipc.ts`
- Modify: `apps/desktop/src/renderer/lib/types.ts`
- Test: `packages/shared/test/ipc.test.ts`

**Interfaces:**
- Produces（shared）:
  - `knowledge.list` args `z.object({ projectId?: string; status?: "draft" | "approved" | "archived" }).default({})`
  - `knowledge.get` args `{ id: string }`
  - `knowledge.forTask` args `{ taskId: string }`
  - `knowledge.generate` args `{ taskId: string }`
  - `knowledge.update` args `{ id: string; title?: string; summary?: string; contentMd?: string }`
  - `knowledge.setStatus` args `{ id: string; status: "draft" | "approved" | "archived" }`
  - `knowledge.delete` args `{ id: string }`
  - `projects.register` / `projects.update` 增加 `autoSummary?: boolean`
  - `WorkerEvent` 增加 `{ type: "postmortem_changed"; taskId: string; issueId: string; projectId: string; state: string }`
- Produces（renderer types）:
  - `KnowledgeStatus = "draft" | "approved" | "archived"`
  - `interface PostmortemSummary { id; title; summary: string | null; status: KnowledgeStatus; projectId: string | null; projectName: string | null; issueId: string | null; issueTitle: string | null; taskId: string | null; rootCauseConfidence: "verified" | "suspected"; tags: string[]; createdAt: number; updatedAt: number }`
  - `interface PostmortemDoc extends PostmortemSummary { contentMd: string }`
  - `interface PostmortemJobView { state: "pending" | "running" | "done" | "failed"; attempts: number; error: string | null }`
  - `interface PostmortemForTask { doc: PostmortemDoc | null; job: PostmortemJobView | null }`
  - `Project.autoSummary: boolean`

- [ ] **Step 1: 写失败测试**

```ts
it("parses knowledge channels and rejects unknown status", () => {
  expect(IpcRequestSchema.safeParse({ ch: "knowledge.list", args: {} }).success).toBe(true);
  expect(IpcRequestSchema.safeParse({ ch: "knowledge.generate", args: { taskId: "t1" } }).success).toBe(true);
  expect(IpcRequestSchema.safeParse({ ch: "knowledge.setStatus", args: { id: "k1", status: "nope" } }).success).toBe(false);
  expect(IpcRequestSchema.safeParse({ ch: "projects.update", args: { id: "p1", autoSummary: true } }).success).toBe(true);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/shared/test/ipc.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

按上面的 schema 加到 `IpcRequestSchema`，`autoSummary: z.boolean().optional()` 同时加到 `projects.register` 与 `projects.update` 的 args。renderer 类型按接口定义补齐，`WorkerEvent` 联合同步。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/shared/test/ipc.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared apps/desktop/src/renderer/lib/types.ts
git commit -m "feat(postmortem): add knowledge ipc contract"
```

---

### Task 10: 「复盘」一级模块（导航、列表、详情、编辑）

**Files:**
- Modify: `apps/desktop/src/renderer/app/navigation.ts`
- Modify: `apps/desktop/src/renderer/app/App.tsx`
- Modify: `apps/desktop/src/renderer/components/shell/rail.tsx`
- Modify: `apps/desktop/src/renderer/lib/queries.ts`
- Create: `apps/desktop/src/renderer/features/postmortems/postmortems-view.tsx`
- Create: `apps/desktop/src/renderer/features/postmortems/postmortem-detail-view.tsx`
- Test: `apps/desktop/src/renderer/features/postmortems/postmortems-view.test.tsx`

**Interfaces:**
- Consumes: Task 9 的 IPC 与类型。
- Produces:
  - `Route` 增加 `{ kind: "postmortems" }` 与 `{ kind: "postmortem"; id: string }`
  - `usePostmortems(projectId: string | null, status: KnowledgeStatus | null)`
  - `usePostmortem(id: string | null)`
  - `usePostmortemForTask(taskId: string | null)`
  - 页面：项目下拉（全部 + 项目名）、状态筛选（全部/已启用/草稿/已停用）、表格行点击进入详情；详情可编辑标题/摘要/正文，启停、删除

- [ ] **Step 1: 写失败测试**

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
// mock ../lib/bridge 的 call：knowledge.list 返回两条（approved/draft）
// 包一层 QueryClientProvider
it("lists postmortems and switches status filter", async () => {
  render(<PostmortemsView />);
  expect(await screen.findByText("登录后刷新导致 401 循环")).toBeTruthy();
  expect(screen.getByText("导出 CSV 内存溢出")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "草稿" }));
  expect(screen.queryByText("登录后刷新导致 401 循环")).toBeNull();
});
```

> 现有 renderer 测试用 `vi.mock` 替换 `lib/bridge`；沿用 `features/issues/issue-list.test.tsx` 的 mock 方式，不要真连 Electron。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/desktop/src/renderer/features/postmortems/postmortems-view.test.tsx`
Expected: FAIL

- [ ] **Step 3: 实现**

- `navigation.ts`：新增路由与 `ROUTE_TITLES`；`Rail` 在「项目」后加 `BookOpen` 图标与「复盘」项，`navActions.reset({ kind: "postmortems" })`。
- `App.tsx`：`RouteView` 增加两个 case；`postmortem_changed` 事件失效 `["postmortems"]`、`["postmortem", id]`、`["postmortem-task", taskId]`、`["issue", issueId]`。
- `queries.ts`：qk 增加 `postmortems(projectId,status)`、`postmortem(id)`、`postmortemTask(taskId)`；对应 `use*`。
- 列表页：`useProjects()` 填下拉；状态筛选用本地 state；行显示标题、项目、状态 badge、更新时间；空态用现有 `EmptyState`。
- 详情页：`Markdown` 渲染 `contentMd`；编辑态用 `Input`（标题/摘要）与 `textarea`（正文）。保存调 `knowledge.update` 并失效查询；状态按钮调 `knowledge.setStatus`；删除用 `Dialog` 二次确认后 `knowledge.delete` 并 `navActions.navigate({ kind: "postmortems" })`。
- 不新增 CSS 文件，全部用现有 Tailwind token 与 `@base-ui/react` 组件。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/desktop/src/renderer/features/postmortems/postmortems-view.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/renderer
git commit -m "feat(postmortem): add postmortem module with list and editor"
```

---

### Task 11: 完成步骤复盘卡片与项目自动总结开关

**Files:**
- Create: `apps/desktop/src/renderer/features/runs/postmortem-card.tsx`
- Modify: `apps/desktop/src/renderer/features/runs/run-steps.tsx`（`DoneStep` 插入卡片）
- Modify: `apps/desktop/src/renderer/features/projects/projects-view.tsx`
- Modify: `apps/desktop/src/renderer/lib/types.ts`（`Project.autoSummary`，Task 9 已加）
- Test: `apps/desktop/src/renderer/features/runs/postmortem-card.test.tsx`

**Interfaces:**
- Consumes: `usePostmortemForTask`；`knowledge.generate`；导航 `{ kind: "postmortem"; id }`。
- Produces: `PostmortemCard({ taskId }: { taskId: string })`；项目编辑弹窗新增「复盘」面板与 `autoSummary` 保存字段。

- [ ] **Step 1: 写失败测试**

```tsx
// @vitest-environment jsdom
it("offers generate when there is no doc and disables while pending", async () => {
  // mock call: knowledge.forTask -> { doc: null, job: { state: "pending", attempts: 1, error: null } }
  render(<PostmortemCard taskId="t1" />);
  expect(await screen.findByRole("button", { name: "生成中" })).toHaveProperty("disabled", true);
});

it("shows retry after a failed job", async () => {
  // mock job state failed + error "CLI 超时"
  expect(await screen.findByText("CLI 超时")).toBeTruthy();
  expect(screen.getByRole("button", { name: "重新生成" })).toBeTruthy();
});

it("links to the existing document", async () => {
  // mock doc 存在
  expect(await screen.findByRole("button", { name: "查看复盘" })).toBeTruthy();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/desktop/src/renderer/features/runs/postmortem-card.test.tsx`
Expected: FAIL

- [ ] **Step 3: 实现**

- 卡片状态严格按设计 5.2：无 doc 无 job → 「生成复盘」；pending/running → 「生成中」禁用；failed → 显示 `error` + 「重新生成」；有 doc → 摘要 + 「查看复盘」。
- `knowledge.generate` 成功后失效 `["postmortem-task", taskId]` 与 `["postmortems"]`。
- `DoneStep` 在 COMPLETED 分支、`MergeAction` 之前渲染 `<PostmortemCard taskId={task.id} />`。
- 项目弹窗：state `autoSummary` 从 project 初始化；保存 payload 加 `autoSummary`；新增 `PanelSection title="复盘"`，内放 `PermissionRow` + `Switch`，说明「修复成功后自动生成复盘草稿；关闭后可在问题详情手动生成」。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/desktop/src/renderer/features/runs/postmortem-card.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/renderer
git commit -m "feat(postmortem): show postmortem card and project toggle"
```

---

### Task 12: 全量验证与文档

**Files:**
- Modify: `CLAUDE.md`（能力清单与流程新增复盘/错题本）
- Modify: `README.md`（若存在功能列表则补一行）
- Test: 全量

**Interfaces:**
- Produces: 无新接口；确保实现与 Spec 一致。

- [ ] **Step 1: 更新 CLAUDE.md**

在「任务执行模型」补：完成后自动入队复盘作业（项目开关 `auto_summary`），作业独立 5 秒轮询，生成 `draft`；用户确认后物化为只读 `.md` 注入 Plan prompt。在「Renderer」补「复盘」一级模块与 rail 顺序。在「关键不变量」补：复盘不改变任务状态、draft 不注入、复盘 Agent 只读。

- [ ] **Step 2: 跑全量测试**

Run: `npm test`
Expected: 全部通过（当前 330 passed / 1 skipped 的基线之上新增用例全绿）

- [ ] **Step 3: 跑类型检查与构建**

Run: `npm run typecheck && npm run build:worker`
Expected: 无错误；`apps/worker/dist/bootstrap.js` 与 migrations 目录生成

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md README.md
git commit -m "docs: record postmortem memory capability"
```

---

## Self-Review 记录

- **Spec 覆盖**：数据模型（Task 1/2）、生成流程（Task 3/5/7/8）、手动生成与重试（Task 8/11）、规划注入与权限（Task 4/5/6）、UI（Task 10/11）、IPC（Task 9）、测试与文档（Task 12）均有任务。
- **类型一致性**：`PostmortemAnalysis`、`MemoryProjection`、`PostmortemJob` 的字段在各任务间保持同名；`knowledge.generate` 在 IPC、RPC、卡片三处一致。
- **Review Focus 对应测试**：重复生成（Task 1/8/11）、崩溃接管（Task 1/7）、非法输出（Task 3/7）、worktree 回收（Task 7）、空索引预算（Task 5）。
