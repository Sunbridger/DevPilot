# 完成任务合并 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 任务 COMPLETED 后，用户可选择一个本地分支，把 `devpilot/<taskId8>` 合并进去，并可选回收 worktree 与分支。

**Architecture:** worker 内的确定性 git 操作，不经过 Agent。目标分支被主工作区 checkout 时就地合并（要求干净）；否则在临时 worktree 中合并后删除。合并结果写入 `agent_tasks` 三列，状态机不变。

**Tech Stack:** TypeScript strict、git CLI（经 `gitExec`）、SQLite + Drizzle、Zod IPC、vitest（Electron Node）、React + Tailwind v4。

**Spec:** `docs/superpowers/specs/2026-11-28-task-merge-design.html`

## Global Constraints

- 测试命令：`npm test -- <path>`；禁止改成 `npx vitest`。类型检查 `npm run typecheck` 必须通过。
- 不 push、不建 PR、不 checkout 用户当前分支、不 stash、不 reset 工作区。
- merge 失败必须 `git merge --abort`，不留半合并状态。
- Agent 工具面不变；合并是 worker 的确定性操作。
- 状态机不变：COMPLETED 仍是终态，合并信息由三个新列表达。
- 目标分支被主工作区 checkout 且工作区脏 → 直接报错 `DIRTY_TREE`。
- 同一项目同一时刻只允许一个 merge（进程内串行锁）。
- 时间戳统一 epoch ms INTEGER。
- 新 renderer 测试文件头写 `// @vitest-environment jsdom`。

## Review Focus

1. **目标分支被主工作区 checkout 且工作区脏** —— 期望 `DIRTY_TREE`，用户未提交改动、HEAD、分支都不变。
2. **merge 冲突** —— 期望 `CONFLICT:<files>`，分支未前进，没有任何 `MERGE_HEAD` / 冲突标记残留。
3. **目标分支未被 checkout** —— 期望在临时 worktree 中合并，主工作区当前分支与 HEAD 完全不变，临时目录被删除。
4. **合并成功但 worktree / 分支删除失败** —— 期望仍返回成功并记录合并，附 `warning`。
5. **目标分支或任务分支不存在、任务未完成、重复合并** —— 期望对应错误码，不做任何 git 写操作。

---

## File Structure

| 文件 | 责任 |
|---|---|
| `packages/db/src/migrations/0011_task_merge.sql` | 三列合并记录 |
| `packages/db/src/repositories/tasks.ts` | `setMerge` / 读取 |
| `packages/shared/src/ipc.ts` | `tasks.mergeTargets` / `tasks.merge` |
| `packages/git/src/merge.ts` | 分支列表、占用检测、merge 与冲突回滚 |
| `apps/worker/src/task-merge.ts` | 校验、错误码、记录、清理、项目锁 |
| `apps/worker/src/bootstrap.ts` | RPC 接线与事件 |
| `apps/desktop/src/renderer/features/runs/merge-model.ts` | 弹窗纯逻辑（默认值、禁用原因） |
| `apps/desktop/src/renderer/features/runs/merge-dialog.tsx` | 合并按钮与弹窗 |
| `apps/desktop/src/renderer/features/runs/run-steps.tsx` | 完成步骤挂载入口 |
| `apps/desktop/src/renderer/lib/{types,errors}.ts` | 类型与文案 |

---

### Task 1: 数据模型与任务字段

**Files:**
- Create: `packages/db/src/migrations/0011_task_merge.sql`
- Modify: `packages/db/src/schema.ts`、`packages/db/src/repositories/tasks.ts`、`apps/worker/src/bootstrap.ts` 的 `taskSummary`、`apps/desktop/src/renderer/lib/types.ts`
- Test: `packages/db/test/autofix-migration.test.ts`（追加）

**Interfaces:**
- Produces:
  - `TaskRepo.setMerge(id: string, input: { commit: string; branch: string; at: number }): void`
  - `agent_tasks` 新列：`merged_at INTEGER`、`merge_commit TEXT`、`merged_branch TEXT`
  - `taskSummary` 返回 `mergedAt: number | null`、`mergeCommit: string | null`、`mergedBranch: string | null`
  - `TaskSummary`（renderer）增加同名字段。

- [ ] **Step 1: 写失败测试**

在 `autofix-migration.test.ts` 追加：

```ts
it("records merge metadata on a task", () => {
  const d = openDb(":memory:");
  d.sqlite.exec(`INSERT INTO connectors (id,type,name,config_enc,created_at) VALUES ('c1','sentry','s',x'00',0);
    INSERT INTO projects (id,name,path,default_branch,created_at,updated_at) VALUES ('p1','p','/tmp/p','main',0,0);
    INSERT INTO issues (id,connector_id,external_id,title,description_md,severity,source_status,content_hash,first_seen_at,last_seen_at,created_at,updated_at)
      VALUES ('i1','c1','e1','t','d','high','open','h',0,0,0,0);
    INSERT INTO agent_tasks (id,issue_id,project_id,status,created_at,updated_at) VALUES ('t1','i1','p1','COMPLETED',0,0);`);
  const repo = new TaskRepo(d);
  repo.setMerge("t1", { commit: "abc1234", branch: "main", at: 99 });
  const row = d.sqlite.prepare("SELECT merged_at, merge_commit, merged_branch FROM agent_tasks WHERE id='t1'").get();
  expect(row).toEqual({ merged_at: 99, merge_commit: "abc1234", merged_branch: "main" });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -- packages/db/test/autofix-migration.test.ts`
Expected: FAIL（列不存在 / `setMerge` 不存在）

- [ ] **Step 3: 实现**

迁移 SQL：

```sql
ALTER TABLE agent_tasks ADD COLUMN merged_at INTEGER;
ALTER TABLE agent_tasks ADD COLUMN merge_commit TEXT;
ALTER TABLE agent_tasks ADD COLUMN merged_branch TEXT;
```

Drizzle `schema.ts` 的 `agentTasks` 补三列。`setMerge` 用一条 UPDATE。`taskSummary` 映射 `row.merged_at / merge_commit / merged_branch`；renderer `TaskSummary` 补字段。

- [ ] **Step 4: 运行确认通过**

Run: `npm test -- packages/db/test/`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/db apps/worker/src/bootstrap.ts apps/desktop/src/renderer/lib/types.ts
git commit -m "feat(db): record task merge metadata"
```

---

### Task 2: IPC 契约

**Files:**
- Modify: `packages/shared/src/ipc.ts`
- Test: `packages/shared/test/ipc.test.ts`

**Interfaces:**
- Produces:
  - `tasks.mergeTargets`：`{ taskId: string }`
  - `tasks.merge`：`{ taskId: string; targetBranch: string; removeWorktree?: boolean }`（`removeWorktree` 默认 true）
  - `MergeTargets` 返回形状：`{ taskBranch: string; defaultBranch: string; currentBranch: string | null; dirty: boolean; branches: string[]; merged: { commit: string; branch: string; at: number } | null }`

- [ ] **Step 1: 写失败测试**

```ts
it("accepts merge requests", () => {
  expect(IpcRequestSchema.safeParse({ ch: "tasks.mergeTargets", args: { taskId: "t1" } }).success).toBe(true);
  const parsed = IpcRequestSchema.parse({ ch: "tasks.merge", args: { taskId: "t1", targetBranch: "main" } });
  expect(parsed).toMatchObject({ args: { removeWorktree: true } });
});
it("rejects an empty target branch", () => {
  expect(IpcRequestSchema.safeParse({ ch: "tasks.merge", args: { taskId: "t1", targetBranch: "" } }).success).toBe(false);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -- packages/shared/test/ipc.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

在 `IpcRequestSchema` 增加两个通道，`targetBranch: z.string().trim().min(1).max(200)`、`removeWorktree: z.boolean().default(true)`。

- [ ] **Step 4: 运行确认通过**

Run: `npm test -- packages/shared/test/`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/shared
git commit -m "feat(shared): merge IPC channels"
```

---

### Task 3: Git 合并原语

**Files:**
- Create: `packages/git/src/merge.ts`
- Modify: `packages/git/src/index.ts`
- Test: `packages/git/test/merge.test.ts`

**Interfaces:**
- Produces:
  - `listBranches(repoPath: string): Promise<string[]>`
  - `currentBranch(repoPath: string): Promise<string | null>`（detached → null）
  - `isDirty(repoPath: string): Promise<boolean>`
  - `branchExists(repoPath: string, branch: string): Promise<boolean>`
  - `deleteBranch(repoPath: string, branch: string): Promise<void>`
  - `mergeBranch(input: { repoPath; targetBranch; sourceBranch; message; tempRoot }): Promise<MergeResult>`
  - `type MergeResult = { ok: true; commit: string; inPlace: boolean } | { ok: false; code: "DIRTY_TREE" | "BRANCH_CHECKED_OUT" | "CONFLICT" | "MERGE_FAILED"; files?: string[] }`

- [ ] **Step 1: 写失败测试**

真实临时仓库（复用 `worktree.test.ts` 的 `git()` 辅助）：
1. 建分支 `feature` 修改文件并 commit；`mergeBranch({ targetBranch:"main", sourceBranch:"feature" })`（main 在 repoPath checkout、干净）→ `ok:true`、`inPlace:true`、main 含两边内容。
2. main checkout 且有未提交改动 → `DIRTY_TREE`，`git status --porcelain` 原样。
3. repoPath 切到 `other` 分支，目标 `main` 未被 checkout → 在 `tempRoot` 下合并成功，`tempRoot` 目录被清空，repoPath HEAD 仍是 other。
4. 双方改同一行 → `CONFLICT`，`files` 含冲突文件；`git rev-parse -q --verify MERGE_HEAD` 失败；分支 SHA 不变。
5. `listBranches` 包含 main/feature；`currentBranch` 正确；detached 时返回 null。

- [ ] **Step 2: 运行确认失败**

Run: `npm test -- packages/git/test/merge.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

- 校验分支名：`/^[A-Za-z0-9._/-]+$/` 且不以 `-` 开头，否则 `MERGE_FAILED`。
- 用 `git worktree list --porcelain` 解析 `worktree <path>` + `branch refs/heads/<name>`，判断目标分支是否被另一个 worktree 占用。
- 就地合并：脏 → `DIRTY_TREE`；`git merge --no-ff <source> -m <message>` 失败时先 `git diff --name-only --diff-filter=U` 收文件，再 `git merge --abort`（忽略 abort 错误）。
- 临时 worktree：`git worktree add --quiet <tempRoot>/.merge-<uuid8> <target>`；无论成败 finally 中 `git worktree remove --force` + `worktree prune`。
- 成功 commit 用 `git rev-parse HEAD`（在合并所在目录执行）。

- [ ] **Step 4: 运行确认通过**

Run: `npm test -- packages/git/test/`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/git
git commit -m "feat(git): merge a task branch with conflict rollback"
```

---

### Task 4: Worker 合并编排

**Files:**
- Create: `apps/worker/src/task-merge.ts`
- Test: `apps/worker/test/task-merge.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `TaskRepo.setMerge`；Task 3 的 git 函数。
- Produces:
  - `getMergeTargets(deps, taskId): Promise<MergeTargets>`
  - `mergeTask(deps, args: { taskId; targetBranch; removeWorktree }): Promise<{ commit; targetBranch; removedWorktree; warning: string | null }>`
  - `deps` 形状：
    ```ts
    {
      getTask(id): { id; issueId; projectId; status; origin; mergedAt: number | null } | null;
      getProject(id): { path; useWorktree: boolean; defaultBranch: string } | null;
      git: { listBranches; currentBranch; isDirty; branchExists; mergeBranch; deleteBranch };
      setMerge(id, input): void;
      cleanupWorktree(taskId): Promise<void>;
      worktreeRoot: string;
      now(): number;
      log(taskId, payload): Promise<void>;
    }
    ```
  - 错误：抛 `Error`，message 为 `NOT_COMPLETED`、`NO_WORKTREE`、`TASK_NOT_FOUND`、`PROJECT_NOT_FOUND`、`BRANCH_MISSING`、`SAME_BRANCH`、`ALREADY_MERGED`、`DIRTY_TREE`、`BRANCH_CHECKED_OUT`、`CONFLICT:<files>`、`MERGE_FAILED`。
  - 项目级串行锁 `withProjectLock(projectId, fn)`（模块内 Map 链式 Promise）。

- [ ] **Step 1: 写失败测试**

假 git + 内存行数据：
- 未完成 / 直接模式 / 分支不存在 / 目标=源 / 已合并 → 对应错误，`setMerge` 未调用。
- 成功：记录 `{commit, branch, at}`，`log` 一次，`removeWorktree:true` 时调用 `cleanupWorktree` 与 `deleteBranch(repo, "devpilot/<id8>")`。
- `cleanupWorktree` 抛错 → 结果仍成功，`warning==="WORKTREE_REMOVE_FAILED"`。
- `deleteBranch` 抛错 → `warning==="BRANCH_DELETE_FAILED"`（两者都失败时用 `";"` 拼接）。
- `mergeBranch` 返回 `CONFLICT` → 抛 `Error("CONFLICT:a.ts,b.ts")`，不写记录。
- `getMergeTargets`：返回 branches/current/dirty/taskBranch/defaultBranch/merged。

- [ ] **Step 2: 运行确认失败**

Run: `npm test -- apps/worker/test/task-merge.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

任务分支名固定 `devpilot/${taskId.slice(0, 8)}`。校验顺序：TASK_NOT_FOUND → NOT_COMPLETED → NO_WORKTREE → ALREADY_MERGED → SAME_BRANCH → BRANCH_MISSING → 调用 `mergeBranch` → 记录 → 清理。

- [ ] **Step 4: 运行确认通过**

Run: `npm test -- apps/worker/test/`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add apps/worker
git commit -m "feat(worker): task merge orchestration"
```

---

### Task 5: Worker RPC 接线

**Files:**
- Modify: `apps/worker/src/bootstrap.ts`
- Test: `apps/worker/test/task-merge.test.ts`（已有覆盖，接线靠 typecheck + 手工）

**Interfaces:**
- Consumes: Task 4 的 `getMergeTargets` / `mergeTask`；现有 `removeWorktree`、`gitExec`、`logging`、`emit`。
- Produces:
  - handler `"tasks.mergeTargets"` 与 `"tasks.merge"`。
  - `cleanupWorktree` 实现：路径 `join(worktreeRoot, taskId)` 存在才调用 `removeWorktree`。
  - 合并成功后 `emit({ type:"task_changed", taskId, issueId, status:"COMPLETED" })`。
  - 渲染层错误文案（`errors.ts`）：`NOT_COMPLETED`、`NO_WORKTREE`、`BRANCH_MISSING`、`SAME_BRANCH`、`DIRTY_TREE`、`BRANCH_CHECKED_OUT`、`CONFLICT`、`ALREADY_MERGED`、`MERGE_FAILED`。

- [ ] **Step 1: 接线并补错误文案**

把 deps 组装进 `bootstrap.ts`，`git` 字段直接传 `listBranches/currentBranch/isDirty/branchExists/mergeBranch/deleteBranch`。

- [ ] **Step 2: 类型检查**

Run: `npm run typecheck`
Expected: 退出码 0

- [ ] **Step 3: 回归测试**

Run: `npm test -- apps/worker/test/`
Expected: PASS

- [ ] **Step 4: 提交**

```bash
git add apps/worker apps/desktop/src/renderer/lib/errors.ts
git commit -m "feat(worker): expose merge RPC"
```

---

### Task 6: 合并弹窗与完成步骤入口

**Files:**
- Create: `apps/desktop/src/renderer/features/runs/merge-model.ts`、`merge-dialog.tsx`、`apps/desktop/src/renderer/features/runs/merge-model.test.ts`
- Modify: `apps/desktop/src/renderer/features/runs/run-steps.tsx`、`apps/desktop/src/renderer/lib/queries.ts`
- Test: `merge-model.test.ts`

**Interfaces:**
- Produces:
  - `mergeDefaults(targets: MergeTargets): { targetBranch: string; removeWorktree: boolean }`
  - `mergeBlockedReason(targets: MergeTargets, targetBranch: string): string | null` — 目标分支 = 当前 checkout 且有未提交改动 → `"目标分支所在工作区有未提交改动，请先提交或 stash"`；目标 = 任务分支 → `"目标分支不能是任务分支"`；已合并 → `"该任务已经合并过"`。
  - `<MergeAction task={task} />`：任务 COMPLETED 且项目 `useWorktree` 时渲染；未合并显示「合并到分支…」，已合并显示「已合并到 main @abc1234」。
  - 弹窗：目标分支下拉、默认勾选「合并成功后删除 worktree 与任务分支」、主工作区脏状态提示、确认按钮按 `mergeBlockedReason` 禁用。
  - `lib/queries.ts` 增加 `useMergeTargets(taskId: string | null, enabled: boolean)`。

- [ ] **Step 1: 写失败测试**

`merge-model.test.ts`（node 环境即可）：
- 默认目标 = `defaultBranch`；`removeWorktree === true`。
- `dirty && targetBranch === currentBranch` → 返回脏工作区文案。
- `targetBranch === taskBranch` → 返回同分支文案。
- `merged !== null` → 返回已合并文案；否则 null。

- [ ] **Step 2: 运行确认失败**

Run: `npm test -- apps/desktop/src/renderer/features/runs/merge-model.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`DoneStep` 的 COMPLETED 分支在提示条下插入 `<MergeAction task={task} />`。弹窗用现有 `Dialog` / `Field` / `Select` / `Switch` / `Button`。成功后 `toast.success` 并 invalidate `["task", id]`、`["issues"]`、`["projects"]`；失败把 `humanError` 展示在弹窗内，冲突时把文件列表换行展示。

- [ ] **Step 4: 运行确认通过**

Run: `npm test -- apps/desktop/src/renderer/features/runs/merge-model.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add apps/desktop/src/renderer
git commit -m "feat(ui): merge completed task into a branch"
```

---

### Task 7: 全量验证与文档

**Files:**
- Modify: `CLAUDE.md`、`docs/superpowers/specs/2026-11-28-task-merge-design.html`（状态改「已实现」）

- [ ] **Step 1: 全量测试**

Run: `npm test`
Expected: 全部 PASS（E2E skip 允许）

- [ ] **Step 2: 类型检查与构建**

Run: `npm run typecheck && npm run build:worker`
Expected: 退出码 0；`apps/worker/dist/migrations` 含 `0011_task_merge.sql`

- [ ] **Step 3: 更新 CLAUDE.md**

在「关键不变量」把「不 commit/push/merge/checkout 用户分支」改为：「Agent 不 commit/push/merge/checkout 用户分支；用户可在任务完成后显式触发本地 merge（不 push、不切换当前分支），由 worker 执行。」

- [ ] **Step 4: 提交**

```bash
git add CLAUDE.md docs/superpowers
git commit -m "docs: record task merge capability"
```
