# DevPilot MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 macOS 上跑通一条完整闭环：从 Sentry 拉取 Issue → 人工触发修复 → 在独立 Git Worktree 中由 Claude Agent SDK 生成 Plan → 人工审批 → 修改代码 → 测试验证 → 展示 Diff → 生成复盘。

**Architecture:** Electron 主进程只负责窗口/托盘/通知/IPC 路由；一个 `utilityProcess` 承载全部业务（Connector、Git、Task Manager、Agent Runtime、SQLite 写入）；Agent 以 SDK 子进程运行，cwd 固定为任务专属 worktree。业务状态机在 SQLite 中持久化，所有写入带租约与 fencing token。Plan 与 Execute 是两个独立 SDK 会话，Plan 作为结构化业务数据落库，不依赖会话恢复。

**Tech Stack:** Electron + React + TypeScript、Node 22（`utilityProcess`）、SQLite（better-sqlite3）+ Drizzle ORM、`@anthropic-ai/claude-agent-sdk@0.3.332`、simple-git 之外直接用 `git` CLI、vitest、electron-vite、electron-builder。

**Spec:** 本计划附录 A（绑定决策）。完整设计讨论见 2026-11-26 的三轮评审记录；本计划只保留其中已定稿、可执行的部分。

---

## Global Constraints

以下每条都是硬约束，所有任务默认包含：

- Node ≥ 22.5，npm workspaces（本机无 pnpm，不引入 pnpm 依赖项目）。
- TypeScript `strict: true`，禁止 `any` 泄漏到 `packages/*/src`（测试与 spike 除外）。
- SDK 版本锁定 `0.3.332`；运行时必须校验 `claude_code_version ≥ 2.1.314`，否则任务直接 `FAILED(CLI_TOO_OLD)`。
- Plan 阶段工具面：`tools: ['Read','Grep','Glob']`，`disallowedTools` 含 `Bash`；`permissionMode: 'dontAsk'`。
- Execute 阶段：`sandbox.enabled=true`、`failIfUnavailable=true`、`allowUnsandboxedCommands=false`、`network.allowedDomains=[]`；`blockReadsOutsideWorkingDirectories` 与 `blockWritesOutsideWorkingDirectories` 均为 `true`。
- 依赖安装（install）由 Task Manager 在 Agent 会话之外执行；Agent 只跑 test/lint/build。
- Agent 对 git 只允许只读子命令：`status|diff|log|show|blame|grep|rev-parse|ls-files|ls-tree|describe|shortlog`。
- 不 commit、不 push、不 merge、不 checkout 用户分支。
- 单 Electron 实例 + 单 Worker；`agent_tasks` 上 `lease_owner/lease_until/lease_generation` 三者齐全，任何业务写入必须带 fence。
- 所有 git 调用：`git -c color.ui=false -c core.quotepath=false <args>`。
- 时间戳统一 `INTEGER`（epoch ms）；SQLite `journal_mode=WAL`、`busy_timeout=5000`。
- MVP 只发布 macOS arm64。

## Review Focus

最容易让真实用户踩坑、但任何单个任务的测试都不会自然覆盖的五类情况：

1. **项目路径含空格、中文或符号链接** —— 期望：worktree 创建、路径守卫、diff 采集全部正常，不出现 `bad path` 或误判越界。
2. **目标仓库处于 detached HEAD、没有 remote、或有未提交改动** —— 期望：给出明确错误或退化为本地分支，绝不动用户工作区。
3. **App 在 EXECUTING 中被强杀** —— 期望：重启后不重复创建 worktree、不重复应用已有改动、状态可解释。
4. **Sentry Issue 字段缺失或堆栈超长** —— 期望：归一化不抛异常，列表仍能展示，超长内容截断。
5. **同一项目并发两个任务** —— 期望：分支与目录不冲突，租约不串，第二个任务排队而不是抢占。

---

## File Structure

```
apps/desktop/
  src/main/{index.ts, windows.ts, worker-host.ts, ipc/router.ts, secrets.ts, notifications.ts, shell-env.ts, self-test.ts}
  src/preload/index.ts
  src/renderer/{app/, features/issues/, features/tasks/, features/settings/, lib/ipc.ts}
apps/worker/
  src/{bootstrap.ts, rpc.ts, lifecycle.ts}
packages/core/
  src/{status.ts, transition.ts, task-manager.ts, steps.ts, errors.ts, types.ts}
packages/db/
  src/{schema.ts, client.ts, migrations/0001_init.sql, repositories/{tasks.ts, steps.ts, issues.ts, projects.ts, approvals.ts, worktrees.ts}}
packages/git/
  src/{manager.ts, baseline.ts, exec.ts, errors.ts}
packages/agent/
  src/{runtime.ts, policies.ts, schemas/fix-plan.ts, guards/path.ts, guards/git.ts, prompts/plan.ts, prompts/execute.ts}
packages/connectors/
  src/{base.ts, sentry.ts, scheduler.ts, registry.ts}
packages/knowledge/
  src/{postmortem.ts, store.ts, search.ts}
packages/shared/
  src/{ipc.ts, events.ts, contracts.ts}
docs/superpowers/plans/    ← 本文件
```

拆分原则：`core` 不 import electron/drizzle/fs；`db` 只做持久化；`agent` 只包 SDK；`worker` 只做装配与 RPC。

---

## Task 1: Workspace + 状态机

**Files:**
- Create: `package.json`（workspaces）、`tsconfig.base.json`、`vitest.config.ts`、`.gitignore`、`packages/core/package.json`、`packages/core/src/{index.ts,status.ts,transition.ts,errors.ts}`
- Test: `packages/core/test/transition.test.ts`

**Interfaces:**
- Produces: `TaskStatus`、`TaskStep`、`isTerminal(status): boolean`、`canTransition(from, to): boolean`、`transition(from, to): TransitionResult`。
- `TransitionResult = { ok: true; to: TaskStatus } | { ok: false; reason: 'ILLEGAL_TRANSITION' | 'TERMINAL' }`

- [ ] **Step 1: 写失败测试**

```ts
// packages/core/test/transition.test.ts
import { describe, it, expect } from 'vitest';
import { transition, isTerminal } from '../src/index.ts';

describe('task status machine', () => {
  it('allows QUEUED -> PREPARING', () => {
    expect(transition('QUEUED', 'PREPARING').ok).toBe(true);
  });
  it('rejects PREPARING -> COMPLETED', () => {
    expect(transition('PREPARING', 'COMPLETED')).toEqual({ ok: false, reason: 'ILLEGAL_TRANSITION' });
  });
  it('treats COMPLETED/FAILED/CANCELLED as terminal', () => {
    for (const s of ['COMPLETED', 'FAILED', 'CANCELLED'] as const) {
      expect(isTerminal(s)).toBe(true);
      expect(transition(s, 'QUEUED')).toEqual({ ok: false, reason: 'TERMINAL' });
    }
  });
  it('supports plan rejection back to PLANNING', () => {
    expect(transition('PLAN_REVIEW', 'PLANNING').ok).toBe(true);
  });
  it('supports verification retry back to EXECUTING', () => {
    expect(transition('VERIFYING', 'EXECUTING').ok).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/core/test/transition.test.ts`
Expected: FAIL，`Cannot find module '../src/index.ts'`

- [ ] **Step 3: 实现状态机**

`TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]>`，边集合严格为：

```
QUEUED      -> PREPARING, CANCELLED
PREPARING   -> PLANNING, FAILED, CANCELLED
PLANNING    -> PLAN_REVIEW, FAILED, CANCELLED
PLAN_REVIEW -> EXECUTING, PLANNING, FAILED, CANCELLED
EXECUTING   -> VERIFYING, FAILED, CANCELLED
VERIFYING   -> COMPLETED, EXECUTING, FAILED, CANCELLED
COMPLETED | FAILED | CANCELLED -> ∅
```

- [ ] **Step 4: 跑测试确认通过 + 全量回归**

Run: `npx vitest run`
Expected: PASS，5 passed

- [ ] **Step 5: Commit**

```bash
git add package.json tsconfig.base.json vitest.config.ts .gitignore packages/core
git commit -m "feat(core): add workspace and task status machine"
```

---

## Task 2: SQLite schema + 租约/围栏仓储

**Files:**
- Create: `packages/db/src/{schema.ts,client.ts,migrations/0001_init.sql,repositories/tasks.ts,repositories/steps.ts,repositories/approvals.ts,repositories/logs.ts}`
- Test: `packages/db/test/lease.test.ts`、`packages/db/test/steps.test.ts`

**Interfaces:**
- Consumes: `TaskStatus` from `@devpilot/core`。
- Produces:
  - `openDb(file: string): Db`（WAL + busy_timeout）
  - `TaskRepo.acquireLease(taskId, owner, ttlMs, now?): Promise<Lease | null>`
  - `TaskRepo.renewLease(taskId, lease, ttlMs, now?): Promise<boolean>`
  - `TaskRepo.updateFenced(taskId, lease, patch: {status?: TaskStatus; step?: TaskStep | null}, now?): Promise<number>`
  - `StepRepo.startStep(taskId, step, inputHash, lease, now?): Promise<string | null>`
  - `StepRepo.completeStep(runId, taskId, lease, output, now?): Promise<boolean>`
  - `StepRepo.abandonStaleRuns(taskId, lease, now?): Promise<number>`
  - `StepRepo.findReusableRun(taskId, step, inputHash): Promise<{id, output} | null>`
  - `ApprovalRepo.create(taskId, gate, payload): Promise<Approval>`、`ApprovalRepo.decide(id, decision, comment?): Promise<boolean>`、`ApprovalRepo.getPending(taskId): Promise<Approval | null>`
  - `LogRepo.append(taskId, kind, payload): Promise<number>`（返回自增 id，即事件游标）、`LogRepo.since(taskId, id): Promise<TaskEvent[]>`
  - `Lease = { owner: string; generation: number; until: number }`
  - `Approval = { id, taskId, gate: 'plan'|'tool', payloadHash, payload, status, decidedAt }`

- [ ] **Step 1: 写失败测试（并发取租约 + 围栏）**

```ts
it('only one of two acquirers wins', async () => {
  const db = openDb(tmpFile());
  const repo = new TaskRepo(db);
  await repo.create({ id: 't1', issueId: 'i1', projectId: 'p1' });
  const a = await repo.acquireLease('t1', 'W-A', 5000);
  const b = await repo.acquireLease('t1', 'W-B', 5000);
  expect(a?.generation).toBe(1);
  expect(b).toBeNull();
});

it('rejects writes from an expired generation', async () => {
  // 接管后 generation=2；用 generation=1 写入必须返回 0 行
  expect(await repo.updateFenced('t1', staleLease, { status: 'VERIFYING' })).toBe(0);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/db/test/lease.test.ts`
Expected: FAIL，`Cannot find module '@devpilot/db'`

- [ ] **Step 3: 建表并实现仓储**

`0001_init.sql` 至少包含 `projects`、`connectors`、`issues`、`issue_project_bindings`、`agent_tasks`、`task_step_runs`、`task_logs`、`approvals`、`worktrees`、`artifacts`、`knowledge_documents`、`knowledge_fts`、`connector_runs`、`app_settings`。关键约束：

```sql
-- agent_tasks
lease_owner TEXT, lease_until INTEGER, lease_generation INTEGER NOT NULL DEFAULT 0,
version INTEGER NOT NULL DEFAULT 0,
status TEXT NOT NULL, step TEXT, plan_json TEXT, attempt INTEGER NOT NULL DEFAULT 0,
-- task_step_runs
UNIQUE(task_id, step, attempt)
CREATE UNIQUE INDEX ux_step_single_running ON task_step_runs(task_id, step) WHERE status='running';
```

取租约必须是单条原子语句（`UPDATE ... WHERE lease_until IS NULL OR lease_until < ? RETURNING lease_generation`），不得先查后写。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run packages/db`
Expected: PASS；`lease.test.ts` 4 passed、`steps.test.ts` 4 passed

- [ ] **Step 5: Commit**

```bash
git add packages/db
git commit -m "feat(db): sqlite schema with lease and fencing repositories"
```

---

## Task 3: Git Worktree 管理 + 基线采集

**Files:**
- Create: `packages/git/src/{exec.ts,manager.ts,baseline.ts,errors.ts}`
- Test: `packages/git/test/worktree.test.ts`、`packages/git/test/baseline.test.ts`

**Interfaces:**
- Produces:
  - `gitExec(cwd: string, args: string[], env?: Record<string,string>): Promise<string>`（自动加 `color.ui=false`）
  - `inspectWorktree(path: string): Promise<StepInspection>`，`StepInspection = {state:'absent'} | {state:'complete', output:{branch:string; head:string}} | {state:'partial', detail:string}`
  - `createWorktree(input: {repoPath, destPath, branch, baseRef}): Promise<{path, branch, baseCommit}>`
  - `removeWorktree(path): Promise<void>`
  - `captureWorktreeTree(path, baseTree?): Promise<string>`
  - `collectPatch(path, baseTree): Promise<{patch: string; stat: string}>`

- [ ] **Step 1: 写失败测试（含 Review Focus 1/2）**

```ts
it('creates a worktree for a repo path containing spaces and unicode', async () => {
  const repo = makeRepo('repo with space 中文');
  const wt = await createWorktree({ repoPath: repo, destPath: `${tmp}/wt 1`, branch: 'devpilot/t1', baseRef: 'HEAD' });
  expect(await inspectWorktree(wt.path)).toMatchObject({ state: 'complete' });
});

it('refuses to create a worktree from a dirty repo without touching it', async () => {
  const repo = makeRepo('dirty'); writeFileSync(join(repo, 'x.txt'), 'x');
  await expect(createWorktree({ repoPath: repo, destPath: `${tmp}/wt2`, branch: 'devpilot/t2', baseRef: 'HEAD' }))
    .resolves.toBeTruthy(); // 允许创建，但不得修改 repo 工作区
  expect(gitStatus(repo)).toBe(' M x.txt');
});

it('falls back to the local branch when the repo has no remote', async () => {
  const repo = makeRepo('no-remote');
  const wt = await createWorktree({ repoPath: repo, destPath: `${tmp}/wt3`, branch: 'devpilot/t3', baseRef: 'origin/main' });
  expect(wt.baseCommit).toMatch(/^[0-9a-f]{40}$/);
});

it('captureWorktreeTree leaves the real index untouched', async () => {
  const before = gitStatus(repo);
  const tree = await captureWorktreeTree(repo);
  expect(gitStatus(repo)).toBe(before);
  expect(tree).toMatch(/^[0-9a-f]{40}$/);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/git`
Expected: FAIL，模块不存在

- [ ] **Step 3: 实现（直接移植 spikes/src/spike-b/git-baseline.ts 的临时索引方案）**

`createWorktree` 执行 `git worktree add -b <branch> <dest> <baseRef>`，随后 `git worktree lock <dest>`。路径存在时先 `inspectWorktree`：`complete` 直接复用，`partial` 抛 `WorktreeConflictError`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run packages/git`
Expected: PASS；含 detached HEAD 用例（`baseRef` 解析失败 → `BaseRefError`）

- [ ] **Step 5: Commit**

```bash
git add packages/git
git commit -m "feat(git): worktree manager and non-mutating baseline capture"
```

---

## Task 4: Agent Runtime + 工具策略 + 守卫

**Files:**
- Create: `packages/agent/src/{runtime.ts,policies.ts,schemas/fix-plan.ts,guards/path.ts,guards/git.ts,prompts/plan.ts,prompts/execute.ts}`
- Test: `packages/agent/test/{policies.test.ts,git-guard.test.ts,path-guard.test.ts,fix-plan.test.ts}`，`packages/agent/test/runtime.e2e.test.ts`（`DEV_PILOT_E2E=1` 才跑）

**Interfaces:**
- Produces:
  - `buildPlanOptions(ctx: {cwd: string}): Options`
  - `buildExecuteOptions(ctx: {cwd: string; canaryDenyRead?: string[]}): Options`
  - `AgentRuntime.run(req: AgentRunRequest, onEvent: (e: AgentEvent) => void): Promise<AgentRunResult>`
  - `AgentRunRequest = { taskId: string; phase: 'plan'|'execute'|'review'; cwd: string; prompt: string; limits: {maxTurns:number; maxBudgetUsd:number; timeoutMs:number}; outputSchema?: object }`
  - `AgentEvent = { kind: 'session_started'|'assistant_text'|'tool_use'|'tool_result'|'result'|'error'; payload: unknown; ts: number }`
  - `AgentRunResult = { sessionId: string; subtype: string; structured?: unknown; text?: string; costUsd: number; claudeCodeVersion?: string }`
  - `isReadOnlyGitCommand(command: string): boolean`
  - `assertInsideWorktree(root: string, target: string): Promise<void>`
  - `FixPlanSchema`（JSON Schema draft-07）

- [ ] **Step 1: 写失败测试（策略不变量 + git 归一化）**

```ts
it('never ships a plan policy with Bash', () => {
  const o = buildPlanOptions({ cwd: '/tmp/x' });
  expect(o.tools).toEqual(['Read', 'Grep', 'Glob']);
  expect(o.disallowedTools).toContain('Bash');
});

it.each([
  ['git status', true],
  ['git --no-pager log -1', true],
  ['git -c color.ui=false diff', true],
  ['git -C . branch spike-evil', false],
  ['git -C . push', false],
  ['git checkout main', false],
  ['rm -rf /', false],
])('classifies %s as read-only=%s', (cmd, expected) => {
  expect(isReadOnlyGitCommand(cmd)).toBe(expected);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/agent`
Expected: FAIL

- [ ] **Step 3: 实现策略与守卫**

`buildExecuteOptions` 必须写入 Global Constraints 的全部沙箱约束；`isReadOnlyGitCommand` 先做 shell 分词，跳过 `-C <p>`、`-c <k=v>`、`--git-dir`、`--work-tree`、`--no-pager`，取第一个非选项 token 作为子命令，再查白名单。

`FixPlanSchema` 顶层 `required` 只能包含 `properties` 中存在的键，所有对象 `additionalProperties: false`，并包含 `repro`。

- [ ] **Step 4: 跑测试确认通过；E2E 用例单独跑**

Run: `npx vitest run packages/agent`
Expected: PASS（E2E 默认 skip）

Run（可选，需凭据）: `DEV_PILOT_E2E=1 ANTHROPIC_AUTH_TOKEN=... npx vitest run packages/agent/test/runtime.e2e.test.ts`
Expected: 一次真实 Plan 会话返回 `structured_output`，且未产生任何写文件

- [ ] **Step 5: Commit**

```bash
git add packages/agent
git commit -m "feat(agent): sandboxed runtime policies, path and git guards"
```

---

## Task 5: Task Manager（状态驱动核心）

**Files:**
- Create: `packages/core/src/{task-manager.ts,steps.ts}`
- Test: `packages/core/test/task-manager.test.ts`、`packages/core/test/recovery.test.ts`

**Interfaces:**
- Consumes: `TaskRepo`、`StepRepo`、`GitManager`、`AgentRuntime`、`CommandRunner`。
- Produces:
  - `createTaskManager(deps: TaskManagerDeps): TaskManager`
  - `TaskManager.runOnce(taskId: string): Promise<{ status: TaskStatus; step: TaskStep | null }>`（单步推进，测试可直接调用）
  - `TaskManager.approvePlan(taskId, approvalId, patch?): Promise<Result<void>>`
  - `TaskManager.rejectPlan(taskId, approvalId, reason): Promise<Result<void>>`
  - `TaskManager.recoverAll(): Promise<{ resumed: string[]; failed: string[] }>`

- [ ] **Step 1: 写失败测试（快乐路径 + 重启恢复）**

```ts
it('walks QUEUED -> PLAN_REVIEW and stops for approval', async () => {
  const tm = createTaskManager(fakes());
  const task = await tm.enqueue({ issueId: 'i1', projectId: 'p1' });
  await tm.runOnce(task.id); // PREPARING -> PLANNING
  await tm.runOnce(task.id); // PLANNING -> PLAN_REVIEW
  expect((await repo.get(task.id))!.status).toBe('PLAN_REVIEW');
});

it('does not recreate the worktree after a crash between side effect and write', async () => {
  // git.inspectWorktree 返回 complete，但 task_step_runs 里是 abandoned
  await tm.runOnce('t1');
  expect(git.calls.createWorktree).toHaveBeenCalledTimes(1);
});

it('gives two concurrent tasks on the same project distinct branches and dirs', async () => {
  const t1 = await tm.enqueue({ issueId: 'i1', projectId: 'p1' });
  const t2 = await tm.enqueue({ issueId: 'i2', projectId: 'p1' });
  await Promise.all([tm.runOnce(t1.id), tm.runOnce(t2.id)]);
  const branches = git.calls.createWorktree.map((c) => c.branch);
  expect(new Set(branches).size).toBe(2);
});

it('rejects verification when the test command fails, and retries once', async () => {
  runner.exitCode = 1;
  await tm.runOnce('t1'); // VERIFYING -> EXECUTING
  expect((await repo.get('t1'))!.status).toBe('EXECUTING');
  expect((await repo.get('t1'))!.attempt).toBe(1);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/core/test/task-manager.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`runOnce` 的结构固定为：取租约 → `abandonStaleRuns` → 找第一个未完成且 `input_hash` 不匹配的步骤 → `inspect()` 对账 → 执行 → fenced 写入。`INSTALL_DEPS` 通过 `CommandRunner` 在 Agent 之外执行。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run packages/core`
Expected: PASS；`recovery.test.ts` 覆盖「EXECUTING 中断 + 工作区干净 → 重跑」「工作区有改动 → 新会话带 diff 续跑」

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): deterministic task manager with resumable steps"
```

---

## Task 6: Worker 进程 + IPC + 主进程宿主

**Files:**
- Create: `packages/shared/src/{ipc.ts,events.ts,contracts.ts}`、`apps/worker/src/{bootstrap.ts,rpc.ts,lifecycle.ts}`、`apps/desktop/src/main/{index.ts,windows.ts,worker-host.ts,ipc/router.ts,secrets.ts,shell-env.ts}`、`apps/desktop/src/preload/index.ts`
- Test: `packages/shared/test/ipc-contract.test.ts`、`apps/worker/test/host.test.ts`

**Interfaces:**
- Produces:
  - `IpcRequest` / `IpcResponse` 联合类型 + zod schema
  - `TaskEvent = { id: number; taskId: string; kind: string; payload: unknown }`
  - `WorkerHost.start(): Promise<void>`、`WorkerHost.stop(): Promise<void>`、`WorkerHost.call<T>(req): Promise<T>`
  - Renderer API：`window.devpilot.{listIssues, enqueueFix, getTask, approvePlan, rejectPlan, cancelTask, onTaskEvent}`
  - Worker 侧通道：`issues.list`、`tasks.enqueue`、`tasks.get`、`tasks.approvePlan`、`tasks.rejectPlan`、`tasks.cancel`、`events.since`

- [ ] **Step 1: 写失败测试（契约 + 宿主生命周期）**

```ts
it('rejects an unknown channel', () => {
  expect(() => IpcRequestSchema.parse({ ch: 'nope', args: {} })).toThrow();
});
it('starts and stops the worker without leaking', async () => {
  const host = createWorkerHost({ script: fixtureWorker });
  await host.start();
  expect(await host.call({ ch: 'ping' })).toEqual({ pong: true });
  await host.stop();
  expect(host.isRunning()).toBe(false);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run apps/worker/test/host.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`worker-host` 用 `utilityProcess.fork`，`detached` 无关；崩溃时最多自动重启 3 次并写 `app_settings.last_worker_crash`。主进程不 open DB。`shell-env.ts` 从登录 shell 解析 PATH 并注入 worker 环境。

- [ ] **Step 4: 跑测试 + 启动验证**

Run: `npx vitest run packages/shared apps/worker`
Expected: PASS

Run: `npm run dev`
Expected: 窗口出现，DevTools 控制台无 IPC 错误；关窗后 worker 仍存活（托盘常驻）

- [ ] **Step 5: Commit**

```bash
git add packages/shared apps/worker apps/desktop
git commit -m "feat(ipc): utility process host and typed ipc contract"
```

---

## Task 7: Sentry Connector + 调度

**Files:**
- Create: `packages/connectors/src/{base.ts,sentry.ts,scheduler.ts,registry.ts}`
- Test: `packages/connectors/test/{sentry-normalize.test.ts,scheduler.test.ts,ingest.test.ts}`、`packages/connectors/test/fixtures/sentry-*.json`

**Interfaces:**
- Produces: `BaseConnector`、`normalizeSentryIssue(raw: unknown): NormalizedIssue`、`Scheduler.tick(now: number): Promise<TickReport>`
- `NormalizedIssue` 字段：`externalId, title, descriptionMd, severity, sourceStatus, sourceUrl, stackTrace, occurredAt, raw`

- [ ] **Step 1: 写失败测试（Review Focus 4）**

```ts
it('keeps a truncated description for a 2MB stack trace', () => {
  const issue = normalizeSentryIssue(fixtureWithHugeStack());
  expect(issue.descriptionMd.length).toBeLessThanOrEqual(20_000);
  expect(issue.stackTrace.length).toBeLessThanOrEqual(50);
});

it('does not throw when title, culprit and metadata are missing', () => {
  expect(() => normalizeSentryIssue({ id: 'x' })).not.toThrow();
});

it('advances the cursor only after all pages are committed', async () => {
  // 第二页抛错 -> cursor 不变
  await expect(scheduler.tick(now)).resolves.toMatchObject({ cursorAdvanced: false });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/connectors`
Expected: FAIL

- [ ] **Step 3: 实现**

`fetchEvents(cursor)` 返回 `{ events, nextCursor }`；`ingest` 在同一事务里 upsert issues 并写 cursor。退避序列 `[30s, 2m, 10m, 1h]`，用注入的 `now` 计算，不读真实时钟。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run packages/connectors`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/connectors
git commit -m "feat(connectors): sentry normalization and transactional polling"
```

---

## Task 8: 项目注册、Issue 绑定与通知

**Files:**
- Create: `packages/git/src/project.ts`、`packages/db/src/repositories/projects.ts`、`packages/db/src/repositories/bindings.ts`、`apps/desktop/src/renderer/features/settings/ProjectList.tsx`、`apps/desktop/src/main/notifications.ts`
- Test: `packages/git/test/project.test.ts`、`apps/desktop/src/renderer/features/settings/ProjectList.test.tsx`

**Interfaces:**
- Consumes: `gitExec`、`Db`。
- Produces:
  - `registerProject(input: RegisterProjectInput): Promise<Project>`
  - `checkProjectHealth(id: string): Promise<ProjectHealth>`，`ProjectHealth = { pathExists, isGitRepo, hasUncommittedChanges, currentBranch, headCommit, checkedAt }`
  - `bindIssue(issueId, projectId, source: 'manual'|'auto'): Promise<void>`、`resolveProjectForIssue(issueId): Promise<Project | null>`
  - `notify(kind: 'plan_review'|'completed'|'failed', title: string, body: string): void`

- [ ] **Step 1: 写失败测试**

```ts
it('rejects a directory that is not a git repo', async () => {
  await expect(registerProject({ name: 'x', path: plainDir, commands: {} })).rejects.toThrow('NOT_A_GIT_REPO');
});

it('rejects a path inside the app data directory', async () => {
  await expect(registerProject({ name: 'x', path: join(appData, 'worktrees'), commands: {} })).rejects.toThrow('PATH_RESERVED');
});

it('reports a dirty repo without modifying it', async () => {
  writeFileSync(join(repo, 'dirty.txt'), 'x');
  const h = await checkProjectHealth('p1');
  expect(h.hasUncommittedChanges).toBe(true);
  expect(gitStatus(repo)).toBe('?? dirty.txt');
});

it('does not let auto-matching overwrite a manual binding', async () => {
  await bindIssue('i1', 'p-manual', 'manual');
  await bindIssue('i1', 'p-auto', 'auto');
  expect((await resolveProjectForIssue('i1'))!.id).toBe('p-manual');
});

it('dedupes identical notifications within 60s', () => { /* fake timers */ });
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/git/test/project.test.ts`
Expected: FAIL，模块不存在

- [ ] **Step 3: 实现**

路径校验：`realpath` 后拒绝符号链接逃逸、拒绝与 `appData/worktrees` 重叠。`bindIssue` 在 `issue_project_bindings.locked=1` 时忽略 `source='auto'`。`notify` 由主进程实现，worker 通过 RPC 触发；窗口聚焦时不弹。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run packages/git apps/desktop/src/renderer/features/settings`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/git/src/project.ts packages/db/src/repositories apps/desktop/src/renderer/features/settings apps/desktop/src/main/notifications.ts
git commit -m "feat(projects): registration, issue binding and notifications"
```

---

## Task 9: Issue 列表界面

**Files:**
- Create: `apps/desktop/src/renderer/features/issues/{IssueList.tsx,IssueFilters.tsx,useIssues.ts}`、`apps/desktop/src/renderer/lib/ipc.ts`
- Test: `apps/desktop/src/renderer/features/issues/IssueList.test.tsx`

**Interfaces:**
- Consumes: `window.devpilot.listIssues(query)`、`onTaskEvent`
- Produces: `<IssueList onFix={(issueId) => void} />`

- [ ] **Step 1: 写失败测试**

```tsx
it('renders severity, source and project, and calls onFix', async () => {
  mockIpc.listIssues.mockResolvedValue([issue({ severity: 'high', source: 'sentry', projectName: '管理后台' })]);
  render(<IssueList onFix={onFix} />);
  expect(await screen.findByText('管理后台')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '修复' }));
  expect(onFix).toHaveBeenCalledWith('issue-1');
});

it('shows an empty state when nothing matched', async () => {
  mockIpc.listIssues.mockResolvedValue([]);
  render(<IssueList onFix={() => {}} />);
  expect(await screen.findByText('没有匹配的问题')).toBeTruthy();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run apps/desktop/src/renderer/features/issues`
Expected: FAIL

- [ ] **Step 3: 实现**

筛选状态放 URL query（便于刷新恢复）；列表虚拟化留给后续，MVP 直接渲染最近 200 条。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run apps/desktop/src/renderer`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/renderer
git commit -m "feat(ui): issue list with filters and fix action"
```

---

## Task 10: 任务详情（Plan 审批 / 流式日志 / Diff）

**Files:**
- Create: `apps/desktop/src/renderer/features/tasks/{TaskDetail.tsx,PlanReview.tsx,LogStream.tsx,DiffView.tsx,useTaskEvents.ts}`
- Test: `apps/desktop/src/renderer/features/tasks/{PlanReview.test.tsx,LogStream.test.tsx}`

**Interfaces:**
- Consumes: `getTask(taskId)`、`approvePlan`、`rejectPlan`、`onTaskEvent`
- Produces: `<TaskDetail taskId />`

- [ ] **Step 1: 写失败测试**

```tsx
it('disables approve until the plan is loaded', () => {
  render(<PlanReview plan={null} onApprove={vi.fn()} onReject={vi.fn()} />);
  expect(screen.getByRole('button', { name: '批准并执行' })).toBeDisabled();
});

it('appends events by id and ignores duplicates', () => {
  const { result } = renderHook(() => useTaskEvents('t1', [ev(1), ev(2), ev(2)]));
  expect(result.current).toHaveLength(2);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run apps/desktop/src/renderer/features/tasks`
Expected: FAIL

- [ ] **Step 3: 实现**

`useTaskEvents` 维护 `lastEventId`，断线重连时用 `{ sinceId }` 补齐；Diff 用 `<pre>` + 简单着色（不引入 diff 库）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run apps/desktop/src/renderer`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/renderer/features/tasks
git commit -m "feat(ui): task detail with plan approval and live log"
```

---

## Task 11: 复盘 + 知识库检索

**Files:**
- Create: `packages/knowledge/src/{postmortem.ts,store.ts,search.ts}`
- Test: `packages/knowledge/test/{postmortem.test.ts,search.test.ts}`

**Interfaces:**
- Produces:
  - `buildPostmortem(input: {issue, plan, patch, verify, attempts}): string`
  - `deriveRootCauseConfidence(input): 'verified' | 'suspected'`
  - `KnowledgeStore.save(doc): Promise<string>`、`KnowledgeStore.search(q): Promise<Hit[]>`

- [ ] **Step 1: 写失败测试**

```ts
it('marks root cause verified only when the repro test failed before and passes after', () => {
  expect(deriveRootCauseConfidence({ repro: 'new_test', baseline: 'fail', after: 'pass' })).toBe('verified');
  expect(deriveRootCauseConfidence({ repro: 'none', baseline: 'pass', after: 'pass' })).toBe('suspected');
});

it('postmortem contains the real diff stat and the verify verdict', () => {
  const md = buildPostmortem(fixture());
  expect(md).toContain('## 修改文件');
  expect(md).toContain('src/a.txt');
  expect(md).toContain('verdict: pass');
});

it('search only returns approved docs from the same project', async () => { /* ... */ });
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/knowledge`
Expected: FAIL

- [ ] **Step 3: 实现**

FTS5 外部内容表必须建 `AFTER INSERT/UPDATE/DELETE` 三个触发器；检索条件固定 `status='approved' AND project_id=?`，结果附「历史方案，可能不适用」标记字段。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run packages/knowledge`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/knowledge
git commit -m "feat(knowledge): postmortem generation and fts search"
```

---

## Task 12: 打包与自检

**Files:**
- Create: `electron-builder.yml`、`apps/desktop/src/main/self-test.ts`、`scripts/verify-package.sh`
- Modify: `apps/desktop/src/main/index.ts`（识别 `--self-test`）

**Interfaces:**
- Produces: `npm run package:mac`；`DevPilot.app --self-test` 退出码 0/1

- [ ] **Step 1: 写失败测试（打包断言）**

```ts
it('asarUnpack includes the SDK platform binary', async () => {
  const cfg = await loadBuilderConfig();
  expect(cfg.asarUnpack).toContain('**/node_modules/@anthropic-ai/claude-agent-sdk*/**');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run scripts/packaging.test.ts`
Expected: FAIL，配置文件不存在

- [ ] **Step 3: 实现打包配置与自检**

`electron-builder.yml`：`asarUnpack` 覆盖 `@anthropic-ai/claude-agent-sdk` 与 `@anthropic-ai/claude-agent-sdk-darwin-arm64`；`mac.target = dmg`；`hardenedRuntime: true`。自检模式：创建临时 worktree → 跑一次只读 Plan（`maxTurns: 2`）→ 校验 `claude_code_version` → 退出。

- [ ] **Step 4: 跑打包 + 自检**

Run: `npm run package:mac`
Expected: 构建成功，产物在 `dist/`

Run: `dist/mac-arm64/DevPilot.app/Contents/MacOS/DevPilot --self-test`
Expected: 退出码 0，日志含 `claude_code_version=2.1.3xx`

- [ ] **Step 5: Commit**

```bash
git add electron-builder.yml scripts apps/desktop/src/main/self-test.ts
git commit -m "build: mac arm64 packaging with sdk self-test"
```

---

## Appendix A: 绑定决策（来自设计与 Spike 结论）

1. Plan / Execute 是两个独立 SDK 会话；Plan 以 `structured_output` 落库，执行时序列化进 prompt。**不使用 `resume` 承担流程控制**。
2. 业务状态由 SQLite 状态机负责；SDK 只负责一次会话内的执行。
3. 租约获取/续期分离；所有写入带 `lease_generation`；接管前必须清杀旧进程组（`kill(-pgid)`）。
4. 步骤恢复 = `input_hash` 复用判断 + `inspect()` 现场对账；数据库无法保证外部副作用 exactly-once。
5. 基线采集用临时索引（`GIT_INDEX_FILE`），不碰真实 Index；基线产物不进入 Agent patch。
6. install 在 Agent 之外执行；Agent 沙箱 `allowedDomains` 恒为空。
7. 文件工具不在沙箱内，靠 `blockWritesOutsideWorkingDirectories` + path guard；shell 靠 sandbox；git refs 靠只读子命令白名单（Spike A11 实测：沙箱不拦 `git branch`）。
8. 最终验证以 Task Manager 拿到的退出码为准，不采信模型自述。

## Appendix B: 已知缺口（不在 MVP 内解决，但必须记录）

- Windows：SDK sandbox 在原生 Windows 不可用，需 WSL2；MVP 只发 macOS arm64。
- `defer` 工具级审批：不实现，拒即失败。
- 多 Worker / 并发执行：单 Worker 是硬约束，不做分布式租约。
- 向量检索、跨源 Issue 去重、自动项目映射：全部延后。
- 打包签名与公证：需要 Apple Developer 账号，属于发布流程而非代码任务。
