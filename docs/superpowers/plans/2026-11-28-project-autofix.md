# 项目级自动修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 项目可开启自动修复：新问题按 Sentry release 的 commit 建 worktree，自动规划、按配置自动审批，并用队列/预算/严重度限制成本。

**Architecture:** 数据落在现有 SQLite（单写者 = worker）。worker 每轮 tick 先跑一次 autofix sweep：纯函数 `autofixDecision` 判断候选，`resolveReleaseCommit` 把 release → commit 并缓存，`TaskManager.enqueue` 以 `origin='auto'` 建任务。基线 commit 存在 `agent_tasks.base_commit`，`prepareWorkspace` 用它建 worktree。自动审批在状态机内瞬时完成 `PLAN_REVIEW → EXECUTING`，不新增迁移边。

**Tech Stack:** TypeScript strict、SQLite + Drizzle（迁移用裸 SQL）、Zod IPC、vitest（必须在 Electron Node 下跑）、React + Tailwind v4。

**Spec:** `docs/superpowers/specs/2026-11-28-project-autofix-design.md`

## Global Constraints

- 所有测试命令用 `npm test -- <path>`（脚本已用 `ELECTRON_RUN_AS_NODE=1 electron`）；禁止改成 `npx vitest`。
- 类型检查 `npm run typecheck` 必须通过。
- 状态机唯一来源 `packages/core/src/status.ts`；不得新增 `PLANNING → EXECUTING` 边。
- 所有状态写入经 `transition()` / `move()`；不改 lease/fencing 语义。
- 时间戳统一 epoch ms INTEGER；「当日」按本地日历日 `new Date(now).setHours(0,0,0,0)`。
- 自动修复必须 `use_worktree=1`，在 worker 的 `projects.update` / `projects.register` 里强制，不依赖 UI。
- 自动基线只来自 Sentry release 的 commit；解析失败停止，不回退 `default_branch`。
- IPC 变更必须三处同步：`packages/shared/src/ipc.ts`、`apps/worker/src/bootstrap.ts` handler、renderer `lib/types.ts`。
- 不改 `packages/core` 对 electron/drizzle/fs 的依赖禁令（core 只依赖端口）。
- 不 commit/push/merge/checkout 用户分支。
- 新 renderer 测试文件头写 `// @vitest-environment jsdom`。

## Review Focus

1. **Sentry release 版本为空，或 release 详情 404** —— 期望：不建任务，问题标记 `release_missing`，同一输入不重复发通知。
2. **token 缺 `org:read`（401/403）** —— 期望：30 分钟内不重复请求，问题标 `release_forbidden`，不阻塞其他项目。
3. **本地仓库没有该 commit 且按 SHA fetch 失败** —— 期望：标 `commit_missing`，绝不用 `default_branch` 顶替。
4. **关闭审批但 plan confidence 低于阈值** —— 期望：任务停在 `PLAN_REVIEW`，发审批通知，不自动执行。
5. **预算跨日/跨时区恢复** —— 期望：本地日历日零点后自动恢复入队；同一天内不重复扣同一任务。

---

## File Structure

| 文件 | 责任 |
|---|---|
| `packages/db/src/migrations/0009_project_autofix.sql` | 新增列 |
| `packages/db/src/schema.ts` / `schema-projects.ts` | Drizzle 字段同步 |
| `packages/db/src/repositories/{projects,issues,tasks,approvals,logs}.ts` | 新列读写、候选查询、预算数据 |
| `packages/shared/src/cost.ts` | CNY 预算换算，worker/renderer 共用 |
| `packages/shared/src/ipc.ts` | 项目配置字段、自动修复事件与通知 |
| `packages/connectors/src/{sentry,sentry-http}.ts` | release 版本提取与 release 详情 |
| `packages/git/src/manager.ts` | 按 commit 校验 / fetch |
| `packages/core/src/autofix.ts` | 纯判定：候选、严重度、置信度 |
| `packages/core/src/task-manager.ts` | base commit、自动审批、自动任务重试次数 |
| `apps/worker/src/release-baseline.ts` | release → commit 解析 + 缓存 |
| `apps/worker/src/autofix.ts` | sweep：查询、预算、入队、blocked、汇总通知 |
| `apps/worker/src/bootstrap.ts` | tick 接入、RPC、查询字段、通知 |
| `apps/desktop/src/main/index.ts` | 新通知类型 |
| `apps/desktop/src/renderer/...` | 项目页区块、问题标记、基线展示 |

---

### Task 1: 数据库迁移与仓储字段

**Files:**
- Create: `packages/db/src/migrations/0009_project_autofix.sql`
- Modify: `packages/db/src/schema.ts`、`packages/db/src/schema-projects.ts`
- Modify: `packages/db/src/repositories/projects.ts`、`issues.ts`、`tasks.ts`、`approvals.ts`、`logs.ts`、`packages/db/src/index.ts`
- Test: `packages/db/test/autofix-migration.test.ts`（新建）、`packages/db/test/issue-ingest.test.ts`

**Interfaces:**
- Consumes: 现有 `openDb`、`IssueRepo`、`TaskRepo`、`ApprovalRepo`。
- Produces:
  - `IssueRepo.setRelease(connectorId: string, externalId: string, version: string | null, now?: number): boolean` — 值变化时返回 true 并清空 blocked。
  - `IssueRepo.setReleaseCommit(issueId: string, commit: string, now?: number): void`
  - `IssueRepo.setBlocked(issueId: string, reason: string, now?: number): boolean` — 仅当原为 NULL 时返回 true。
  - `IssueRepo.clearBlocked(issueId: string, now?: number): void`
  - `IssueRepo.clearBlockedForProject(projectId: string, now?: number): void`
  - `TaskRepo.create` 输入增加 `origin?: "manual" | "auto"`、`baseCommit?: string | null`、`maxAttempts?: number`。
  - `TaskRepo.countNonTerminal(projectId: string): number`
  - `TaskRepo.listAutoCreatedSince(projectId: string, since: number): Array<{ id: string; model: string | null; costUsd: number }>`
  - `LogRepo.listResultEvents(taskId: string): Array<{ payload: string | null; ts: number }>`
  - `ApprovalRepo.decide(id, decision, comment?, now?, decidedBy?: "human" | "auto")`，`ApprovalRecord` 增加 `decidedBy: string | null`。
  - `ProjectRow` 增加 `autoFix`、`autoFixRequireApproval`、`autoFixMinConfidence`、`autoFixMinSeverity`、`autoFixMaxQueued`、`autoFixDailyBudgetCny`、`autoFixEnabledAt`。

- [ ] **Step 1: 写失败测试**

`packages/db/test/autofix-migration.test.ts`：

```ts
import { describe, it, expect } from "vitest";
import { openDb, IssueRepo } from "@devpilot/db";

describe("autofix migration", () => {
  it("adds autofix columns with defaults", () => {
    const d = openDb(":memory:");
    d.sqlite.exec(`INSERT INTO projects (id,name,path,default_branch,created_at,updated_at)
      VALUES ('p1','p','/tmp/p','main',0,0)`);
    const row = d.sqlite.prepare(
      "SELECT auto_fix, auto_fix_require_approval, auto_fix_max_queued, auto_fix_daily_budget_cny FROM projects WHERE id='p1'"
    ).get() as any;
    expect(row).toEqual({
      auto_fix: 0, auto_fix_require_approval: 1,
      auto_fix_max_queued: 1, auto_fix_daily_budget_cny: 20,
    });
  });

  it("setBlocked only reports the first transition", () => {
    const d = openDb(":memory:");
    const repo = new IssueRepo(d);
    d.sqlite.exec(`INSERT INTO connectors (id,type,name,config_enc,created_at) VALUES ('c1','sentry','s',x'00',0)`);
    d.sqlite.exec(`INSERT INTO issues (id,connector_id,external_id,title,description_md,severity,source_status,content_hash,first_seen_at,last_seen_at,created_at,updated_at)
      VALUES ('i1','c1','e1','t','d','high','open','h',0,0,0,0)`);
    expect(repo.setBlocked("i1", "release_missing", 1)).toBe(true);
    expect(repo.setBlocked("i1", "release_missing", 2)).toBe(false);
  });
});
```

在 `issue-ingest.test.ts` 追加：同一条问题第二次 ingest 时 `releaseVersion` 为空，已有 `release_version` 不被清空。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/db/test/autofix-migration.test.ts`
Expected: FAIL（表缺列 / 方法不存在）

- [ ] **Step 3: 写迁移与仓储实现**

迁移 SQL 与 spec §5.1 完全一致。Drizzle schema 只补 `agentTasks` 的 `origin`/`baseCommit` 与 `projects` 新字段（`schema.ts` 的 issues 表未被使用，不必补）。`IssueRepo.ingest` 的 INSERT 列表加 `release_version`，UPSERT 加 `release_version = COALESCE(excluded.release_version, issues.release_version)`。`NormalizedIssue` 临时用 `(issue as any).releaseVersion` 读，Task 3 再补类型。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/db/test/`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add packages/db
git commit -m "feat(db): add project autofix schema and repositories"
```

---

### Task 2: 共享成本换算与 IPC 契约

**Files:**
- Create: `packages/shared/src/cost.ts`、`packages/shared/test/cost.test.ts`
- Modify: `packages/shared/src/index.ts`、`packages/shared/src/ipc.ts`、`packages/core/src/ports.ts`、`packages/connectors/src/sentry.ts` 的 `NormalizedIssue` 无关部分不动
- Test: `packages/shared/test/ipc.test.ts`

**Interfaces:**
- Produces:
  - `CNY_PER_USD = 7.2`
  - `taskCostCny(events: Array<{ kind: string; payload: string | null; ts: number }>, model: string | null | undefined, costUsd: number): number` — DeepSeek 可估算时用 `deepSeekCostFromEvents(...).cny`，否则 `costUsd * CNY_PER_USD`。
  - `IpcRequestSchema` 的 `projects.register` / `projects.update` 增加可选字段：`autoFix?: boolean`、`autoFixRequireApproval?: boolean`、`autoFixMinConfidence?: "low"|"medium"|"high"`、`autoFixMinSeverity?: Severity`、`autoFixMaxQueued?: int 1..20`、`autoFixDailyBudgetCny?: number 0..10000`。
  - `WorkerEvent` 增加 `{ type: "autofix_blocked"; projectId: string; count: number; reasons: Record<string, number> }`。
  - `TaskNotificationKind` 增加 `"autofix_blocked"`；`TaskNotification` 增加可选 `projectId?: string`。
  - `packages/core/src/ports.ts` 的 `TaskNotificationKind` 同步增加该值；`ProjectView` 增加 `autoFix?: boolean`、`autoFixRequireApproval?: boolean`、`autoFixMinConfidence?: string`。

- [ ] **Step 1: 写失败测试**

`packages/shared/test/cost.test.ts`：

```ts
import { describe, it, expect } from "vitest";
import { taskCostCny, CNY_PER_USD } from "../src/cost.ts";

it("falls back to USD × 7.2 for unknown models", () => {
  expect(taskCostCny([], "claude-x", 2)).toBeCloseTo(2 * CNY_PER_USD);
});
it("prefers DeepSeek event estimate", () => {
  const ev = [{ kind: "result", ts: 0, payload: JSON.stringify({ usage: { inputTokens: 1_000_000, outputTokens: 0 } }) }];
  expect(taskCostCny(ev, "deepseek-flash", 99)).toBeGreaterThan(0);
  expect(taskCostCny(ev, "deepseek-flash", 99)).toBeLessThan(5);
});
```

`ipc.test.ts` 追加：`projects.update` 接受 `autoFixDailyBudgetCny: 50`；`autoFixMaxQueued: 0` 被拒绝。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/shared/test/cost.test.ts packages/shared/test/ipc.test.ts`
Expected: FAIL（模块 / 字段不存在）

- [ ] **Step 3: 实现**

`cost.ts` 直接复用 `deepSeekCostFromEvents`，`events.length > 0 && ds && ds.events > 0` 才采用估算。`ipc.ts` 新增 `ConfidenceSchema`，在两个项目通道里补字段。`ports.ts` 只补类型。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/shared/test/`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/shared packages/core/src/ports.ts
git commit -m "feat(shared): autofix IPC fields and CNY cost helper"
```

---

### Task 3: Sentry release 版本与 commit 读取

**Files:**
- Modify: `packages/core/src/issue.ts`、`packages/connectors/src/sentry.ts`、`packages/connectors/src/sentry-http.ts`、`packages/connectors/src/index.ts`
- Test: `packages/connectors/test/sentry-normalize.test.ts`、`packages/connectors/test/sentry-http.test.ts`

**Interfaces:**
- Produces:
  - `NormalizedIssue.releaseVersion?: string`
  - `normalizeSentryIssue(raw)`：`releaseVersion` 取 `raw.lastRelease?.version`（字符串、非空）。
  - `releaseFromEvent(event: unknown): string | null`：取事件顶层 `release` 字符串。
  - `SentryHttpClient.fetchRelease(version: string): Promise<{ commit: string | null } | { missing: true }>` — GET `/organizations/{orgSlug}/releases/{encodeURIComponent(version)}/`；404 → `{ missing: true }`；取 `lastCommit.id`，否则 `versionInfo.buildHash` 匹配 `^[0-9a-f]{7,40}$`；其他状态抛 `SentryHttpError`。

- [ ] **Step 1: 写失败测试**

`releaseFromEvent({ release: "shop@abc1234" })` → `"shop@abc1234"`；`{ release: null }` → `null`。
`normalizeSentryIssue({ id: "1", lastRelease: { version: "v1" } }).releaseVersion` → `"v1"`。
HTTP：mock transport 返回 `{ lastCommit: { id: "abc1234" } }` → commit 为该值；返回 `{ versionInfo: { buildHash: "deadbeef" } }` → `deadbeef`；404 → `{ missing: true }`；403 → 抛出且 `status === 403`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/connectors/test/sentry-normalize.test.ts packages/connectors/test/sentry-http.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

HTTP 客户端的 `get` 已带 token；404 会被 `get` 抛成 `SentryHttpError`，在 `fetchRelease` 内捕获并转 `{ missing: true }`。`releaseFromEvent` 放在 `sentry.ts` 并从 `index.ts` 导出。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/connectors/test/`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/connectors packages/core/src/issue.ts
git commit -m "feat(connectors): read Sentry release version and commit"
```

---

### Task 4: Git 按 commit 解析与按需 fetch

**Files:**
- Modify: `packages/git/src/manager.ts`、`packages/git/src/index.ts`
- Test: `packages/git/test/worktree.test.ts`

**Interfaces:**
- Produces:
  - `resolveCommit(repoPath: string, rev: string): Promise<string | null>` — `git rev-parse --verify <rev>^{commit}`，失败返回 null。
  - `fetchCommit(repoPath: string, sha: string): Promise<boolean>` — `git fetch --no-tags origin <sha>` 后再次 `resolveCommit`，成功 true。

- [ ] **Step 1: 写失败测试**

在现有 git 测试仓库里：`resolveCommit(repo, "HEAD")` 返回 40/64 位 SHA；`resolveCommit(repo, "0000000")` 返回 null。fetch 用例用注入的假 exec（现有测试的 mock 方式）断言命令参数为 `["fetch","--no-tags","origin",sha]` 且失败时返回 false。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/git/test/worktree.test.ts`
Expected: FAIL（导出不存在）

- [ ] **Step 3: 实现**

两个函数都走 `gitExec`。fetch 失败 catch 后返回 false，不抛。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/git/test/`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/git
git commit -m "feat(git): resolve and fetch commits for autofix baseline"
```

---

### Task 5: 自动修复判定纯函数

**Files:**
- Create: `packages/core/src/autofix.ts`、`packages/core/test/autofix.test.ts`
- Modify: `packages/core/src/index.ts`

**Interfaces:**
- Produces:
  - `SEVERITY_RANK: Record<string, number>`（critical 4 / high 3 / medium 2 / low 1 / info 0）
  - `CONFIDENCE_RANK: Record<string, number>`（low 0 / medium 1 / high 2）
  - `severityMeets(severity: string, min: string): boolean`
  - `meetsConfidence(confidence: string | undefined, min: string): boolean` — 缺省按 `low`，`low` 不被任何 medium/high 阈值满足。
  - `type AutofixSkipReason = "disabled" | "not_open" | "has_task" | "blocked" | "severity" | "before_enabled" | "queue_full" | "budget"`
  - `autofixDecision(issue, project, ctx): { enqueue: true } | { enqueue: false; reason: AutofixSkipReason }`
    - 输入：`issue: { severity, sourceStatus, lastSeenAt, hasAnyTask, blocked }`、`project: { enabled, autoFix, enabledAt, minSeverity, maxQueued, dailyBudgetCny }`、`ctx: { queued, spentTodayCny }`。
    - 判定顺序固定：disabled → not_open → has_task → blocked → before_enabled → severity → queue_full → budget。

- [ ] **Step 1: 写失败测试**

覆盖每条 reason 一个断言，外加：
- `enabledAt=100, lastSeenAt=99` → `before_enabled`
- `dailyBudgetCny=0` → 预算永不触发
- `queued=1, maxQueued=1` → `queue_full`
- `minSeverity="high"` 时 `medium` 被拒、`critical` 通过

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/core/test/autofix.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

纯函数，无 import 副作用；`packages/core/src/index.ts` 导出。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/core/test/autofix.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/core
git commit -m "feat(core): pure autofix candidate decision"
```

---

### Task 6: TaskManager 基线 commit、自动审批、自动任务重试

**Files:**
- Modify: `packages/core/src/ports.ts`、`packages/core/src/task-manager.ts`
- Test: `packages/core/test/task-manager.test.ts`

**Interfaces:**
- Produces:
  - `TaskView` 增加 `origin: "manual" | "auto"`、`baseCommit: string | null`。
  - `TaskStore.create` 输入增加 `origin?`、`baseCommit?`、`maxAttempts?`。
  - `TaskManager.enqueue(input: { issueId: string; projectId: string; origin?: "manual" | "auto"; baseCommit?: string | null })`。
  - `prepareWorkspace` 用 `task.baseCommit ?? project.defaultBranch` 作为 `baseRef`。
  - `move(task, lease, to, step, opts?: { silent?: boolean })`：`silent` 时跳过 `plan_review` 通知。
  - `runPlan` 进入 `PLAN_REVIEW` 后尝试自动批准；`approvals.decide(..., decidedBy="auto")`；低置信度写 `autofix_escalated` 日志并保持 PLAN_REVIEW。

- [ ] **Step 1: 写失败测试**

在现有 `setup()` 基础上新增用例：
1. `enqueue({ origin: "auto", baseCommit: "abc1234" })` 后跑完 PLANNING，`createWorktree` 的 `baseRef === "abc1234"`。
2. 自动任务 + 项目 `autoFixRequireApproval=false` + plan confidence `high`、阈值 `medium`：一次 `runOnce` 后任务进入 `EXECUTING`，`approvals.decide` 收到 `"auto"`，`notifier` 未收到 `plan_review`。
3. 同上但 confidence `low`、阈值 `medium`：任务停在 `PLAN_REVIEW`，notifier 收到 `plan_review`，日志含 `autofix_escalated`。
4. 手工任务（`origin` 缺省）即使 `autoFixRequireApproval=false` 也停在 `PLAN_REVIEW`。
5. 自动任务 `maxAttempts === 1`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- packages/core/test/task-manager.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`setup()` 的 `tasks.create` 测试桩要透传新字段；`ProjectView` 桩补 `autoFixRequireApproval` 与 `autoFixMinConfidence`。自动批准逻辑写在 `runPlan` 末尾，复用已取的 project（`workspaceOf` 已返回），避免二次查询。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- packages/core/test/task-manager.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/core
git commit -m "feat(core): autofix baseline and auto-approval in task manager"
```

---

### Task 7: Worker 基线解析与 sweep

**Files:**
- Create: `apps/worker/src/release-baseline.ts`、`apps/worker/src/autofix.ts`
- Test: `apps/worker/test/release-baseline.test.ts`、`apps/worker/test/autofix.test.ts`

**Interfaces:**
- Consumes: `autofixDecision`、`taskCostCny`、`IssueRepo`、`TaskRepo`、`LogRepo`。
- Produces:
  - `createReleaseResolver(deps: { fetchRelease(version): Promise<{commit: string|null}|{missing:true}>; resolveCommit(repoPath, rev): Promise<string|null>; fetchCommit(repoPath, sha): Promise<boolean>; now(): number })`
    → `resolve(projectId: string, repoPath: string, version: string): Promise<{ ok: true; commit: string } | { ok: false; reason: "release_missing" | "release_forbidden" | "commit_missing" }>`
    缓存键 `${projectId}:${version}`；404 → `release_missing` 缓存 10 分钟；抛错且 `status===401||403` → `release_forbidden` 缓存 30 分钟；其他错误缓存 10 分钟；成功缓存不失效。
  - `runAutofixSweep(deps: SweepDeps): Promise<{ enqueued: number; blocked: number }>`
    `SweepDeps = { sqlite, issues: IssueRepo, tasks: TaskRepo, logs: LogRepo, resolver, latestRelease(issueId: string): Promise<string | null>, enqueue(input: { issueId; projectId; baseCommit }): Promise<string>, notifyBlocked(projectId: string, count: number, reasons: Record<string, number>): void, now(): number }`
    流程：查 `auto_fix=1 AND enabled=1` 的项目 → 每项目查候选（绑定、无任务、非 blocked、`source_status='open'`、`last_seen_at >= auto_fix_enabled_at`）→ 计算 queued 与 spentTodayCny → 按 `severity rank DESC, last_seen_at DESC` 逐个判定：
    1. `releaseVersion` 为空时调 `latestRelease(issueId)`；拿到则 `issues.setRelease(...)` 并继续，拿不到 → `release_missing`。
    2. `autofixDecision` 通过后 `resolver.resolve(projectId, projectPath, releaseVersion)`。
    3. 成功 → `issues.setReleaseCommit` 并 `enqueue(..., baseCommit)`；失败 → `setBlocked(reason)` 并累计首次阻断数。
    4. 每项目阻断数 >0 时调用一次 `notifyBlocked`。
  - 预算：`listAutoCreatedSince(projectId, dayStart)` + `logs.listResultEvents(taskId)` + `taskCostCny(events, model, costUsd)` 求和。

- [ ] **Step 1: 写失败测试**

`release-baseline.test.ts`：
- 成功解析 → `{ok:true}`，第二次同 version 不再调用 fetchRelease。
- 404 → `release_missing`；30 分钟后同一 version 重新请求（用可控 `now`）。
- 抛 `{status:403}` → `release_forbidden`；10 分钟后仍不请求（未到 30 分钟）。
- release 有 commit 但本地缺失、fetch 失败 → `commit_missing`。

`autofix.test.ts`（内存库 + 假 resolver）：
- 队列上限 1：已有 1 个非终态自动任务时不再入队。
- 预算 ¥0 视为不限；预算 ¥1 且当日已花 ¥2 → 不入队。
- 两条候选严重度 high/medium、阈值 high：只入队 high。
- 解析失败：`setBlocked` 只对首次返回 true，`notifyBlocked` 收到 count=1。
- `enabledAt` 之前的问题不入队。
- `releaseVersion` 为空但 `latestRelease` 返回 `"v1"`：调用 `setRelease` 并用 `"v1"` 继续解析；`latestRelease` 返回 null → `release_missing`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/worker/test/release-baseline.test.ts apps/worker/test/autofix.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

Sweep 内所有 SQL 用 `sqlite.prepare`；候选查询列：`i.id, i.severity, i.source_status, i.release_version, i.release_commit, i.last_seen_at, i.autofix_blocked`，`hasAnyTask` 用 `EXISTS (SELECT 1 FROM agent_tasks t WHERE t.issue_id=i.id)`。项目绑定用 `issue_project_bindings`。预算的当日零点：`const d = new Date(now); d.setHours(0,0,0,0);`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/worker/test/`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add apps/worker
git commit -m "feat(worker): release baseline resolver and autofix sweep"
```

---

### Task 8: Worker 装配、RPC 与通知

**Files:**
- Create: `apps/worker/src/projects-rpc.ts`、`apps/worker/src/issue-queries.ts`
- Modify: `apps/worker/src/bootstrap.ts`
- Test: `apps/worker/test/projects-rpc.test.ts`（新建）、`apps/worker/test/issue-queries.test.ts`（新建）

**Interfaces:**
- Consumes: Task 7 的 `createReleaseResolver` / `runAutofixSweep`、Task 2 的 IPC 字段。
- Produces:
  - `updateProject(sqlite: Sqlite, args: ProjectUpdateArgs, now?: number): Promise<void>`（`projects-rpc.ts`），`listProjects(sqlite: Sqlite): ProjectListRow[]`；`bootstrap.ts` 的 handler 改为调用它们。
  - `listIssues(sqlite: Sqlite, args: IssueListArgs): IssueListRow[]`（`issue-queries.ts`），返回包含 `releaseVersion`、`releaseCommit`、`autofixBlocked`；`bootstrap.ts` 复用，`issues.get` 也走同一映射。
  - `tick()` 在选取任务前执行 `runAutofixSweep(...)`；sweep 抛错只写 stderr，不影响任务推进。
  - `latestRelease(issueId)` 的实现：从问题所属 connector 的配置构造 `SentryHttpClient`，调 `fetchLatestEvent(issueId)` 后 `releaseFromEvent`；异常返回 null。
  - `enqueue` 走 `manager.enqueue({ issueId, projectId, origin: "auto", baseCommit })`。
  - `projects.register` / `projects.update` 接受新字段并写库；若 `autoFix === true`，同时 `use_worktree = 1`；开关从关到开时写 `auto_fix_enabled_at = now`，从开变关不改。
  - `projects.list` 返回新字段 + `autoFixQueued`、`autoFixSpentTodayCny`。
  - `issues.list` / `issues.get` 返回 `releaseVersion`、`releaseCommit`、`autofixBlocked`；`tasks.*` 返回 `origin`、`baseCommit`。
  - 系统通知：`notifyBlocked` 发 `kind="autofix_blocked"`，`issueTitle = \`${projectName}：${count} 个问题未自动修复\``，`issueId=""`、`projectId` 填写；同一项目同一本地日期只发一次（`app_settings` 键 `autofix_blocked_notified.<projectId>`，值 `YYYY-MM-DD`）。
  - 数据源配置更新（`projects.dataSource.update`）与自动修复重新开启时调用 `issues.clearBlockedForProject(projectId)`。
  - sweep 有入队或新增 blocked 时 `emit({ type: "autofix_blocked", projectId, count, reasons })` 或 `emit({ type: "task_changed", ... })` 走现有任务事件；每轮每项目最多一条 `autofix_blocked`。

- [ ] **Step 1: 写失败测试**

`projects-rpc.test.ts`（`openDb(":memory:")` + 直接插一行 project）：
- `updateProject(sqlite, { id: "p1", autoFix: true, useWorktree: false })` 后 `listProjects(sqlite)[0]` 同时 `autoFix=true`、`useWorktree=true`，且 `autoFixEnabledAt > 0`。
- 再次 `updateProject(sqlite, { id: "p1", autoFix: true })` 不改变 `autoFixEnabledAt`。
- `updateProject(sqlite, { id: "p1", autoFixMinConfidence: "high", autoFixDailyBudgetCny: 50 })` 持久化。
- `autoFix: false` 再把 `autoFixEnabledAt` 保留为最后一次开启时间。

`issue-queries.test.ts`：插入带 `release_version`、`autofix_blocked` 的问题，断言 `listIssues(...)[0]` 三个新字段存在（null 也在对象里）。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/worker/test/projects-rpc.test.ts apps/worker/test/issue-queries.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

注意 `projects.update` 的 SQL 目前用 `COALESCE(?, col)`；`auto_fix_enabled_at` 需要条件写：开关由 0→1 时写 now，否则保持。用一次 SELECT 旧值再 UPDATE。`listProjects` 的派生统计用两条 `SELECT COUNT(*)` / 预算求和，避免在 renderer 计算。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/worker/test/`
Expected: PASS；再跑 `npm run typecheck` 确认无类型断裂。

- [ ] **Step 5: 提交**

```bash
git add apps/worker
git commit -m "feat(worker): wire autofix sweep, RPC fields and notifications"
```

---

### Task 9: 桌面主进程通知与 renderer 类型

**Files:**
- Modify: `apps/desktop/src/main/index.ts`、`apps/desktop/src/renderer/app/App.tsx`、`apps/desktop/src/renderer/lib/types.ts`、`apps/desktop/src/renderer/lib/labels.ts`
- Test: `apps/desktop/src/renderer/lib/labels.test.ts`（新建）

**Interfaces:**
- Produces:
  - `handleTaskNotification` 支持 `autofix_blocked`：标题「自动修复未启动」，正文 `notification.issueTitle`，`issueId` 为空时不绑定点击。
  - `App.tsx` 在 `event.type === "autofix_blocked"` 时失效 `["issues"]`、`["projects"]`、`["stats"]`。
  - `Project` 类型增加 `autoFix`、`autoFixRequireApproval`、`autoFixMinConfidence`、`autoFixMinSeverity`、`autoFixMaxQueued`、`autoFixDailyBudgetCny`、`autoFixEnabledAt`、`autoFixQueued`、`autoFixSpentTodayCny`。
  - `IssueSummary` 增加 `releaseVersion: string | null`、`releaseCommit: string | null`、`autofixBlocked: string | null`；`TaskSummary` 增加 `origin`、`baseCommit`。
  - `AUTOFIX_BLOCK_REASON_LABEL: Record<string, string>`：`release_missing`「未取到 release」、`release_forbidden`「无权限读取 release」、`commit_missing`「本地缺少该 commit」。

- [ ] **Step 1: 写失败测试**

`labels.test.ts`：三个原因映射到对应中文；未知值回退原字符串。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/desktop/src/renderer/lib/labels.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`main/index.ts` 的 `notify` 第四个参数为可选回调，直接传 `() => {}`。类型只加字段，不改现有查询结构。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/desktop/src/renderer/lib/labels.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add apps/desktop/src/main apps/desktop/src/renderer/lib
git commit -m "feat(desktop): autofix types and notification"
```

---

### Task 10: 项目页「自动修复」区块

**Files:**
- Modify: `apps/desktop/src/renderer/features/projects/projects-view.tsx`
- Test: `apps/desktop/src/renderer/features/projects/projects-view.test.tsx`（新建，jsdom）

**Interfaces:**
- Consumes: `Project` 新字段、`call("projects.update", ...)`。
- Produces:
  - `ProjectPanel` 改为具名导出（`export function ProjectPanel`），供测试直接渲染。
  - 表单状态：`autoFix`、`autoFixRequireApproval`、`autoFixMinConfidence`、`autoFixMinSeverity`、`autoFixMaxQueued`、`autoFixDailyBudgetCny`，重置依赖 `project?.id`。
  - 区块位于「Agent 权限」之后、「数据源 · Sentry」之前。开关文案与 spec §5.6 一致。
  - `autoFix` 开启时：worktree 开关 `disabled` 且强制显示为开；显示提示「自动修复强制使用独立 worktree」。
  - `autoFixRequireApproval` 关闭时才渲染「最低置信度」。
  - 底部显示 `今日已用 ¥x / ¥y · 队列 n 个`；预算为 0 时显示 `今日已用 ¥x · 不限`。
  - 保存时把新字段一起提交；`autoFixMaxQueued` 用 `min 1` 校验。

- [ ] **Step 1: 写失败测试**

用 RTL 渲染 `ProjectPanel`（导出现有组件或渲染 `ProjectsView` 的既有方式）：打开「自动修复」后 Worktree 行处于 disabled；关闭「执行前需要人工审批」后「最低置信度」出现；输入预算 50 保存时 `call` 收到 `autoFixDailyBudgetCny: 50`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/desktop/src/renderer/features/projects/projects-view.test.tsx`
Expected: FAIL

- [ ] **Step 3: 实现**

复用现有 `PanelSection` / `PermissionRow` / `Field` / `Input` / `Switch`。数字输入用 `type="number"` + `Number(event.target.value)`，非法值回落 1 / 0。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/desktop/src/renderer/features/projects/projects-view.test.tsx`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add apps/desktop/src/renderer/features/projects
git commit -m "feat(ui): project autofix settings section"
```

---

### Task 11: 问题列表阻断标记与基线展示

**Files:**
- Modify: `apps/desktop/src/renderer/features/issues/issue-list.tsx`、`properties-panel.tsx`、`lib/labels.ts`
- Test: `apps/desktop/src/renderer/features/issues/issue-list.test.tsx`

**Interfaces:**
- Consumes: `issue.autofixBlocked`、`issue.releaseVersion`、`task.baseCommit`、`AUTOFIX_BLOCK_REASON_LABEL`。
- Produces:
  - 列表行在状态列旁渲染灰色标记「未自动修复」，`title` 为原因映射；`autofixBlocked` 为空时不渲染。
  - 属性栏工作区卡片在「分支」下方增加「基线」：有 `current.baseCommit` 时显示 `release ${issue.releaseVersion ?? "?"} @${baseCommit.slice(0,7)}`，否则显示「默认分支」。

- [ ] **Step 1: 写失败测试**

`issue-list.test.tsx` 追加与现有用例同风格：传入 `autofixBlocked: "release_missing"` 的 issue，断言文本「未自动修复」存在且 `title` 含「未取到 release」；`autofixBlocked: null` 时断言不存在。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- apps/desktop/src/renderer/features/issues/issue-list.test.tsx`
Expected: FAIL

- [ ] **Step 3: 实现**

标记用 `text-caption text-ink-3` 的小徽章，不加新 tab / 红点。基线行只对 `current` 存在时展示。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test -- apps/desktop/src/renderer/features/issues/issue-list.test.tsx`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add apps/desktop/src/renderer/features/issues apps/desktop/src/renderer/lib/labels.ts
git commit -m "feat(ui): show autofix blocked badge and task baseline"
```

---

### Task 12: 全量验证与文档

**Files:**
- Modify: `CLAUDE.md`、`docs/superpowers/specs/2026-11-28-project-autofix-design.md`（状态改为「已实现」）
- Test: 全量

- [ ] **Step 1: 跑全量测试**

Run: `npm test`
Expected: 全部 PASS（允许原有的 E2E skip）

- [ ] **Step 2: 跑类型检查**

Run: `npm run typecheck`
Expected: 退出码 0

- [ ] **Step 3: 构建验证**

Run: `npm run build:worker`
Expected: 生成 `apps/worker/dist/bootstrap.js`，migrations 目录包含 `0009_project_autofix.sql`

- [ ] **Step 4: 手工冒烟**

`npm run dev`：注册一个 Sentry 项目 → 打开自动修复（确认 worktree 被锁定）→ 关闭审批 → 触发一次同步 → 观察问题进入队列；把 token 改成无权限后同步，确认问题出现「未自动修复 · 无权限读取 release」，且通知只发一次。

- [ ] **Step 5: 更新 CLAUDE.md**

在「任务执行模型」加一行：自动修复由 worker tick 的 sweep 入队，基线固定为 Sentry release commit；审批可由项目配置跳过（仅自动任务）；`auto_fix` 强制 worktree。

- [ ] **Step 6: 提交**

```bash
git add CLAUDE.md docs/superpowers
git commit -m "docs: record project autofix behavior"
```
