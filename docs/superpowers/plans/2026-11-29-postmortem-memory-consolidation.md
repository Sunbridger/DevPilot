# 复盘记忆整理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把逐任务复盘整理成「小索引 MEMORY.md + 主题记忆文件 + 按需读取 + 后台合并」，控制规划上下文并保留原始复盘。

**Architecture:** SQLite 仍是事实源；worker 把 approved 主题与新复盘物化为 `MEMORY.md`、`topics/`、`postmortems/`；Plan prompt 只注入 MEMORY.md 内容。后台整理任务把重复原始复盘合并成主题草稿，人工确认后来源复盘退出索引。

**Tech Stack:** Electron 33 + React 18 + TypeScript strict + SQLite（better-sqlite3/Drizzle）+ `@anthropic-ai/claude-agent-sdk@0.3.332` + Vitest（Electron Node）。

**Spec:** `docs/superpowers/specs/2026-11-29-postmortem-memory-consolidation-design.html`

## Global Constraints

- 测试用 `npm test -- <path>`，不得改成系统 Node。
- `packages/core` 不 import electron / drizzle / fs；通过端口注入。
- 不删除原始复盘；合并只改变 `superseded_by` 与索引。
- 整理产物一律 `status='draft'`，人工确认后才合并。
- 自动触发：未合并 approved 复盘 ≥20 篇，或距上次整理新增 ≥8 篇；也可手动触发。
- 索引硬上限：主题 ≤10 条、原始复盘 ≤20 条、MEMORY.md ≤3000 字。
- 不启用 SDK 的 `autoMemoryEnabled` / `autoDreamEnabled`。
- 新增 IPC 必须同步 shared schema、worker handler、renderer 类型。
- renderer 组件测试文件头 `// @vitest-environment jsdom`。

## Review Focus

1. **整理任务与规划并发**：整理产物都是 draft，不能改变正在规划任务的索引；同一项目只允许一个整理任务。
2. **来源校验**：Agent 返回的 sourceIds 不在输入集合、组少于 3 篇、正文没有引用来源时必须整份作废。
3. **合并与回滚**：确认主题后来源复盘退出索引；停用/删除主题后来源必须恢复进索引。
4. **索引预算**：主题与原始复盘再多，MEMORY.md 也必须 ≤3000 字，主题优先。
5. **用户编辑保护**：用户编辑过的主题不会被下一次整理自动覆盖；整理只生成新草稿。

---

### Task 1: 迁移、主题字段与整理作业仓储

**Files:**
- Create: `packages/db/src/migrations/0013_memory_consolidation.sql`
- Create: `packages/db/src/repositories/memory-compaction-jobs.ts`
- Modify: `packages/db/src/index.ts`
- Modify: `packages/knowledge/src/store.ts`（`KnowledgeDocInput` 增加 `sourceIds?` / `supersededBy?` / `pinned?`）
- Test: `packages/db/test/memory-compaction-jobs.test.ts`

**Interfaces:**
- Produces:
  - `MemoryCompactionJobState = "pending" | "running" | "done" | "failed"`
  - `interface MemoryCompactionJob { id; projectId; state; attempts; error; leaseUntil; createdAt; updatedAt }`
  - `class MemoryCompactionJobRepo`：`enqueue(projectId, now?): boolean`、`claimNext(now?, leaseMs?): MemoryCompactionJob | null`、`finish(id, now?)`、`fail(id, error, now?)`、`getForProject(projectId): MemoryCompactionJob | null`

- [ ] **Step 1: 写失败测试**

```ts
const d = openDb(":memory:");
d.sqlite.exec("INSERT INTO projects (id,name,path,default_branch,created_at,updated_at) VALUES ('p1','p','/tmp/p1','main',0,0)");
const repo = new MemoryCompactionJobRepo(d);
expect(repo.enqueue("p1", NOW)).toBe(true);
expect(repo.enqueue("p1", NOW)).toBe(false);
const job = repo.claimNext(NOW, 60_000)!;
expect(job.projectId).toBe("p1");
expect(job.attempts).toBe(1);
expect(repo.claimNext(NOW + 1, 60_000)).toBeNull();
repo.fail(job.id, "boom", NOW);
expect(repo.getForProject("p1")?.state).toBe("failed");
```

- [ ] **Step 2: 跑测试确认失败** — `npm test -- packages/db/test/memory-compaction-jobs.test.ts`
- [ ] **Step 3: 实现迁移与仓储**

```sql
ALTER TABLE knowledge_documents ADD COLUMN source_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE knowledge_documents ADD COLUMN superseded_by TEXT;
ALTER TABLE knowledge_documents ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS memory_compaction_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  lease_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mc_jobs_state ON memory_compaction_jobs(state, created_at);
```

仓储按 `postmortem-jobs.ts` 的模式实现，id 为 `mc_<projectId>`；`enqueue` 用 `INSERT ... ON CONFLICT(project_id) DO NOTHING`。
`store.ts` 的 `KnowledgeDocInput` 增加上述可选字段，`save` 写入三列；`mapDoc` 解析。

- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(memory): add topic fields and compaction jobs"`

---

### Task 2: 知识库的记忆查询与主题合并

**Files:**
- Modify: `packages/knowledge/src/store.ts`
- Modify: `packages/knowledge/src/index.ts`
- Test: `packages/knowledge/test/memory-store.test.ts`

**Interfaces:**
- Produces:
  - `KnowledgeDoc` 增加 `sourceIds: string[]; supersededBy: string | null; pinned: boolean`
  - `listMemory(projectId): KnowledgeDoc[]`：approved topics 在前，approved 且 `superseded_by IS NULL` 的 postmortems 在后；各自 pinned 优先、updated_at DESC
  - `listUnmergedPostmortems(projectId, limit = 20): KnowledgeDoc[]`
  - `countUnmergedPostmortems(projectId): number`
  - `getSources(topicId): Array<{ id: string; title: string; status: string }>`
  - `approveTopic(topicId, now?): boolean`：事务内归档同项目重叠来源的旧 topic，写入 `superseded_by`，topic→approved
  - `unmergeTopic(topicId, now?): boolean`：清空来源 `superseded_by`，topic→archived

- [ ] **Step 1: 写失败测试**：保存一个 topic（sourceIds 两篇）与两篇 postmortem；`approveTopic` 后 `listMemory` 只返回 topic，`getSources` 两篇；`unmergeTopic` 后两篇回到 `listMemory`。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**：source_ids 用 JSON 存储；重叠判断在 JS 内解析后比较。
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(memory): query and merge topic memories"`

---

### Task 3: 索引构建与 MEMORY.md 投影

**Files:**
- Create: `packages/knowledge/src/memory-index.ts`
- Modify: `packages/knowledge/src/index.ts`
- Modify: `apps/worker/src/memory-files.ts`
- Test: `packages/knowledge/test/memory-index.test.ts`
- Test: `apps/worker/test/memory-files.test.ts`

**Interfaces:**
- Produces:
  - `interface MemoryIndexEntry { id; kind: "topic"|"postmortem"; fileName; title; summary; tags: string[]; pinned: boolean }`
  - `buildMemoryIndex(entries: MemoryIndexEntry[]): string`（主题≤10、原始≤20、总字数≤2800、标题40/摘要80/标签3）
  - `MemoryEntry`（core）改为包含 `id`、`kind`、`pinned`、`fileName`（相对路径）
  - `MemoryProjection` 增加 `indexText: string`
  - `createMemoryProjection({ root, listMemory })`：写 `<root>/<projectId>/MEMORY.md`、`topics/<id>.md`、`postmortems/<id>.md`；空集合清理整个项目目录内的记忆文件
- 投影入口改为 `knowledgeStore.listMemory(projectId)`。

- [ ] **Step 1: 写失败测试**：长条目与超量条目被截断；主题排在原始前；文件路径为 `topics/` / `postmortems/`；MEMORY.md 内容等于 `indexText`；空集合清理旧文件。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(memory): project MEMORY.md with topics"`

---

### Task 4: Plan prompt 与引用快照接入新索引

**Files:**
- Modify: `packages/core/src/ports.ts`
- Modify: `packages/core/src/task-manager.ts`
- Test: `packages/core/test/task-manager.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `MemoryProjection.indexText`。
- Produces：`memorySection` 只输出标题、目录、`memory.indexText` 与规则；`memory_refs` 快照条目包含 `kind`、`pinned`。

- [ ] **Step 1: 写失败测试**：memory 带 `indexText` 时 prompt 包含该文本且不再逐条拼 entries；快照 docs 含 `kind: "topic"`。更新既有 memory fixtures 补 `indexText` / `kind` / `id` / `pinned`。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(memory): inject the generated memory index"`

---

### Task 5: 主题整理 Agent 与草稿产出

**Files:**
- Create: `packages/knowledge/src/consolidation.ts`
- Create: `apps/worker/src/memory-consolidation.ts`
- Test: `packages/knowledge/test/consolidation.test.ts`
- Test: `apps/worker/test/memory-consolidation.test.ts`

**Interfaces:**
- Produces:
  - `buildConsolidationPrompt(docs: ConsolidationSource[]): string`
  - `MemoryTopicsSchema`（`{ topics: [{ title, summary, contentMd, tags, sourceIds }] }`）
  - `parseConsolidationOutput(structured, sourceIds: Set<string>)`：组≥3、sourceIds 子集、正文包含至少一个来源标题，否则整份作废
  - `createMemoryConsolidationRunner(deps)`：`runOnce(): Promise<boolean>`；最多取 20 篇未合并复盘；为每个主题写 `kind='topic'`、`status='draft'`、`source_ids`
- 触发与事件：完成后 `emit({ type: "memory_compacted", projectId, topics })`。

- [ ] **Step 1: 写失败测试**：合法输出生成 draft topic；非法 sourceId / <3 篇 / 正文无来源时整份作废、job failed。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**：Agent 只读，`maxTurns 8 / $0.5 / 5 分钟`，cwd 项目路径。
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(memory): consolidate postmortems into topic drafts"`

---

### Task 6: worker 触发、RPC 与审批联动

**Files:**
- Modify: `apps/worker/src/knowledge-rpc.ts`
- Modify: `apps/worker/src/bootstrap.ts`
- Test: `apps/worker/test/knowledge-rpc.test.ts`

**Interfaces:**
- Produces:
  - `knowledge.consolidate` args `{ projectId }` → `{ queued: boolean }`
  - `knowledge.get` 对 topic 返回 `sources`
  - 自动触发：`setStatus` 把 postmortem 置为 approved 后，若 `countUnmerged >= 20` 或距上次完成新增 ≥8 篇则入队
  - 独立 `memoryCompactionTick()` 5 秒轮询、并发 1；事件转发
- `setStatus` 对 `kind='topic'` 且 `status='approved'` 调 `approveTopic`；`archived` 调 `unmergeTopic`。

- [ ] **Step 1: 写失败测试**：手动整理入队；20 篇触发；确认 topic 后 sources 被 superseded；停用后恢复。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(memory): trigger and approve memory consolidation"`

---

### Task 7: IPC 与复盘 UI

**Files:**
- Modify: `packages/shared/src/ipc.ts`
- Modify: `apps/desktop/src/renderer/lib/types.ts`
- Modify: `apps/desktop/src/renderer/features/postmortems/postmortems-view.tsx`
- Modify: `apps/desktop/src/renderer/features/postmortems/postmortem-detail-view.tsx`
- Modify: `apps/desktop/src/renderer/features/runs/memory-refs.tsx`
- Modify: `apps/desktop/src/renderer/app/App.tsx`
- Test: `apps/desktop/src/renderer/features/postmortems/postmortems-view.test.tsx`
- Test: `apps/desktop/src/renderer/features/runs/memory-refs.test.tsx`

**Interfaces:**
- `knowledge.consolidate` channel；`WorkerEvent` 增加 `{ type:"memory_compacted"; projectId; topics }`
- `PostmortemSummary` 增加 `kind`、`sourceIds`、`pinned`；`PostmortemDoc` 增加 `sources?: Array<{id,title,status}>`
- 列表：标题旁显示「主题记忆 / 复盘」；主题显示来源数；顶部「整理项目记忆」按钮（选中具体项目时可用）
- 详情：topic 显示来源列表；停用/删除按既有逻辑恢复来源
- 参考复盘卡片：每行显示「主题记忆 / 复盘」标记

- [ ] **Step 1: 写失败测试**：列表渲染主题标记并触发 `knowledge.consolidate`；refs 卡片显示主题标记。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(memory): show topics and consolidation in the ui"`

---

### Task 8: 文档与全量验证

- [ ] 更新 `CLAUDE.md`：记忆结构（MEMORY.md / topics / postmortems）、整理触发与审批、索引上限。
- [ ] `npm test`、`npm run typecheck`、`npm run build:worker`。
- [ ] Commit `docs: record memory consolidation`。
