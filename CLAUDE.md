# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概览

DevPilot 是 macOS 本地桌面应用，跑通「Issue → 独立 worktree → Claude 生成 Plan → 人工审批 → 改代码 → 测试 → Diff」的修复闭环。

技术栈：Electron 33 + React 18 + TypeScript（strict）+ SQLite（better-sqlite3，WAL）+ Drizzle + `@anthropic-ai/claude-agent-sdk@0.3.332`（锁定版本）。npm workspaces，不使用 pnpm。仅发布 macOS arm64。

## 常用命令

```bash
npm test                                            # 全量测试（当前 330 passed / 1 skipped）
npm test -- packages/core/test/transition.test.ts   # 单个文件或目录
npm run test:watch
npm run typecheck                                   # tsc --noEmit，覆盖 src 与 test
npm run build:worker                                # esbuild 打包 worker + 复制 migrations
npm run build                                       # build:worker + electron-vite 构建 main/preload/renderer
npm run package:mac                                 # build + electron-builder → release/
```

本地开发：`npm run dev`（先 `build:worker`，再由 electron-vite 启动 Electron；renderer 走 HMR，main/preload 改动自动重启）。worker 与 `packages/*` 不在 watch 内，改动后需重新执行 `npm run dev`。

生产构建产物：`npm run build` 后 `npx electron .`（根 `package.json` 的 `main` 指向 `apps/desktop/out/main/index.js`，worker 必须是已构建的 `apps/worker/dist/bootstrap.js`）。主进程按 `DEV_PILOT_RENDERER_URL ?? ELECTRON_RENDERER_URL` 选择 dev server，前者可显式覆盖。

打包自检：`npx electron . --self-test` 或 `release/mac-arm64/DevPilot.app/Contents/MacOS/DevPilot --self-test`。退出码 0 表示 SDK 原生 CLI 可执行、版本达标、只读 Plan 策略生效。

**测试必须跑在 Electron 的 Node 里**：`better-sqlite3` 按 Electron ABI 编译，系统 Node 下加载失败。脚本执行 `ELECTRON_RUN_AS_NODE=1 electron node_modules/vitest/vitest.mjs run`。不要改成 `npx vitest run`。

真实 SDK E2E（需凭据，否则 skip）：`DEV_PILOT_E2E=1 ANTHROPIC_AUTH_TOKEN=... npm test -- packages/agent/test/runtime.e2e.test.ts`。

新增 renderer 组件测试时，文件头必须写 `// @vitest-environment jsdom`；vitest 全局环境是 node，没有默认 DOM。

## 进程与数据流

```
Renderer(React) --window.devpilot--> Preload --invoke--> Main
Main --stdio 单行 JSON RPC--> Worker(Electron as Node 子进程) --> SQLite / git / Agent SDK 子进程
Worker --event 行--> Main --devpilot:event--> Renderer（React Query 失效、日志追加）
```

- **SQLite 单一写者**：只有 worker 打开数据库。main 绝不直连 DB；需要设置时走 `settings.get` RPC（30 秒缓存）。
- Worker 用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` 启动（复用 Electron 的 Node，ABI 与 better-sqlite3 一致）。协议是 `{kind:'call'|'reply'|'event'}` 一行一个 JSON；任何 handler 异常都回 error reply，不能退出进程。
- 打包后 worker 位于 `Resources/apps/worker/dist/bootstrap.js`（asar 之外）；Claude CLI 位于 `app.asar.unpacked/...`，必须显式传给 `pathToClaudeCodeExecutable`，否则 SDK 从 asar 内 spawn 报 `ENOTDIR`。

## 任务执行模型

- **状态机唯一来源**：`packages/core/src/status.ts` 的 `TRANSITIONS`。所有状态写入必须经 `transition()`；COMPLETED/FAILED/CANCELLED 是终态、无出边。「重新修复」= `tasks.enqueue` 新建任务（新 worktree、重新生成并审批 Plan），不是状态回退。
- Worker 每 2 秒 tick，取最多 2 个非终态任务执行 `TaskManager.runOnce`。每个步骤用租约（TTL 31 分钟、心跳 15 秒）+ `lease_generation` fencing 写库，防止重复推进。
- 流程：`QUEUED → PREPARING`（建 worktree）`→ PLANNING`（只读 Agent 产出结构化 Plan，落 `plan_json` + approvals）`→ PLAN_REVIEW`（人工批准）`→ EXECUTING`（采集 baseline tree，再让 Agent 改代码）`→ VERIFYING`（跑项目 `test` 命令）`→ COMPLETED`（采集 diff）。驳回回到 PLANNING 重新规划。
- 自测判定只看改动后 `test` 退出码是否为 0；baseline 退出码只记录/展示。`attempt < maxAttempts`（默认 2）时重跑执行阶段；自动任务 `max_attempts = 1`。
- 自动修复：项目开启 `auto_fix` 后，worker 每轮 tick 先跑 sweep，把「该问题从未建过任务、仍 open、达到严重度阈值、在 `auto_fix_enabled_at` 之后仍出现」的问题自动入队。基线只能是 Sentry release 的 commit（release → `lastCommit.id` → 本地 `rev-parse`，缺失时按 SHA fetch 一次）；解析失败停止并写 `autofix_blocked`（`release_missing` / `release_forbidden` / `commit_missing`），绝不回落默认分支。
- 自动任务才适用「关闭审批」：进 `PLAN_REVIEW` 后立即内部批准（`approvals.decided_by='auto'`），plan confidence 低于项目阈值则停留等人工。手工任务永远需要审批。`auto_fix` 强制 `use_worktree=1`；预算按人民币、任务 `created_at` 归本地日历日，换算逻辑在 `packages/shared/src/cost.ts`。
- 取消：QUEUED/PLAN_REVIEW 立即取消；运行中写 `cancel_requested_at`，在下一个步骤边界生效（首版不硬杀 Agent）。
- 复盘：任务进入 COMPLETED 后，项目开启 `auto_summary` 则自动入队 `postmortem_jobs`（独立 5 秒轮询、10 分钟租约、全局并发 1）；关闭时用户在问题详情手动生成/重试。第三个只读 Agent 只写叙述段，事实由 DB 拼装；产物为 `draft`，确认后变 `approved` 才物化到 `<userData>/memory/<projectId>/`，规划时注入 `MEMORY.md` 内容，由 Agent 用 Read 按需查阅。复盘不改变任务状态。
- 记忆整理：approved 复盘未合并 ≥20 篇、或距上次整理新增 ≥8 篇时自动入队 `memory_compaction_jobs`，也可在复盘页手动「整理项目记忆」。整理 Agent 把 ≥3 篇同模块复盘合并成 `kind='topic'` 的 `draft`；确认后来源复盘写 `superseded_by` 并退出索引，停用/删除主题会恢复来源。原始复盘永不删除。
- 同一 issue 只允许一个活跃任务（DB 部分唯一索引）；`tasks.enqueue` 幂等，返回已有任务 ID。
- Worktree 是项目级开关，默认关闭。关闭时 Agent 直接在项目工作区运行，baseline/diff 仍用临时 `GIT_INDEX_FILE` 采集；开启时使用 `<userData>/worktrees/<taskId>`、分支 `devpilot/<taskId 前 8 位>`，基线是项目 `default_branch`，创建后 `worktree lock`。Diff 只含 Agent 在 baseline 之后的改动。
- 完成后合并（仅 COMPLETED，状态机不变）：`tasks.mergeTargets` 列出目标分支与脏状态，`tasks.merge` 把 `devpilot/<taskId 前 8 位>` 合并进用户选的分支。实现分两层：`packages/git/src/merge.ts` 纯 git 原语，`apps/worker/src/task-merge.ts` 负责校验、错误码、记录与清理。目标分支被主工作区 checkout 时就地合并，工作区脏返回 `DIRTY_TREE`；否则在临时 worktree 合并后删除。冲突返回 `CONFLICT:<files>` 并 `merge --abort`；同项目合并用进程内串行锁。worktree 里遗留的改动先提交到任务分支，避免清理时丢失。结果写入 `agent_tasks.merged_at/merge_commit/merged_branch`；可选回收 worktree 与任务分支，删除失败只附 warning。

## Agent 边界（改 `packages/agent/src/policies.ts` 前必读）

- Plan 会话工具面只有 Read/Grep/Glob（无 Bash/Edit/Write，`permissionMode: dontAsk`）。
- Plan 是自治的：不向用户提问；无法从代码确认的外部信息写 `assumptions`（`impact=high` 时自动任务不自动批准）；多个改法选最小可回滚并写 `alternatives`；缺少产品决策/复现时输出 `blocked`，任务直接 FAILED 并记 `PLAN_BLOCKED`，不进入审批。
- Execute **不再启用 OS 沙箱**；权限来自项目配置：`allowBash`、`allowNetwork`，工具固定 Read/Edit/Write/Grep/Glob（允许 Bash 时再加 Bash）。
- Plan 与 Execute 都使用 `settingSources: ["user","project","local"]`，等同于在该项目目录直接运行 Claude Code：加载 CLAUDE.md、项目/用户 hooks 与设置；嵌套模块的 CLAUDE.md 由 CLI 在访问对应目录时加载。
- 文件工具仍有 path guard + 工作目录限制；git 只允许只读子命令；凭据路径（`~/.ssh` 等）由 PreToolUse 钩子拦截；关闭联网时用命令钩子尽力拦截常见联网命令（无沙箱后无 OS 级强制）。
- Agent 修改 `.gitignore` 直接判 FAILED。
- 运行时要求 `claude_code_version >= 2.1.314`，否则 `CLI_TOO_OLD`。

这些是硬约束，不是提示词建议；修改前先读 `docs/superpowers/plans/2026-11-26-devpilot-mvp.md` 的 Global Constraints。

## IPC 契约

`packages/shared/src/ipc.ts` 的 Zod discriminated union 是 renderer/main/worker 的唯一契约；未知通道在 `handleRequest` 被 `INVALID_REQUEST` 拒绝。新增通道需三处同步：

1. `shared/src/ipc.ts` 加 schema；
2. `apps/worker/src/bootstrap.ts` 的 `createRpcServer` 加 handler；
3. renderer 的 `call<T>()` 与 `lib/types.ts` 加类型。

main 只拦截 `app.info`、`app.pickDirectory`、`app.pendingIssue`、`app.revealWorktree`、`updates.check`，其余透明转发 worker。`updates.check` 由 main 请求 GitHub Releases 最新版本（`RELEASES_API`），与 `app.getVersion()` 比较；无 Release 时返回 `no_release`。

## Workspace 分层

| 包 | 职责 |
|---|---|
| `packages/core` | 状态机、TaskManager、端口接口。不得 import electron/drizzle/fs |
| `packages/db` | SQLite/Drizzle 仓储、migrations |
| `packages/agent` | 只包 Claude SDK：runtime、policies、guards、FixPlan schema |
| `packages/git` | git CLI 封装：worktree、baseline、project 注册 |
| `packages/shared` | IPC/Zod、RPC 帧、派生阶段 `stageOf` |
| `packages/connectors` | Sentry HTTP 客户端、归一化与轮询调度；每个项目可配一个 Sentry 数据源 |
| `packages/knowledge` | 复盘事实包 / 渲染 / 记忆索引 / 主题整理校验；作业与物化在 worker |
| `apps/worker` | 装配所有包 + RPC + tick 调度 |
| `apps/desktop` | Electron main / preload / renderer |

迁移规则：在 `packages/db/src/migrations/` 新增按文件名排序的 `.sql`，按序、事务内执行并记录到 `schema_migrations`；`build:worker` 会把整个 migrations 目录复制到 `apps/worker/dist`。

**构建注意事项**：workspace 包导出 TS 源码（`exports: ./src/index.ts`）。main bundle 只 external `electron` 与 `@anthropic-ai/claude-agent-sdk`，其余（含 workspace 包）必须打进 bundle——externalize workspace 包会让 Electron 运行时加载 `.ts` 并崩溃（`ERR_UNKNOWN_FILE_EXTENSION`）。

## Renderer

- 自绘标题栏 + 单导航栈（无多标签）。`app/navigation.ts` 用 `useSyncExternalStore` 维护 `route/history/index`；顶部只保留返回/前进与搜索，rail 为 问题 / 项目 / 复盘 / 设置。项目管理在 `features/projects/projects-view.tsx`，不在设置里。
- 没有独立通知模块：待审批、完成、失败直接在问题列表的 tab 中查看；rail 的问题图标显示待审批数量（`issues.stats.pendingReview`），Dock badge 同源。系统通知由 worker 的 `task_notification` 事件驱动，不落库、无已读状态。
- 问题的筛选是主内容区表格上方的 tab；不显示左侧过滤面板。项目页也不再显示左侧列表，只有设置保留二级导航。选中的 tab 存 localStorage（`devpilot.issues.tab`），切回模块或重启后恢复；rail 当前模块用 `accent-soft` + accent 文案。
- 问题详情保留右侧属性栏：严重度、项目、来源、次数、创建时间、来源链接与 worktree。属性栏里的严重度与项目都只读；修改走「编辑问题」弹窗（严重度 + `issues.update` 的 `projectId`）。属性栏不重复展示状态、任务等信息，也没有「复制标识」。
- 右侧「工作区」卡片显示改动分支：Worktree 模式为 `devpilot/<taskId 前 8 位>`；直接模式通过 `projects.health` 读取项目当前分支（detached HEAD 单独标注），分支名可点击复制。
- 模型配置在「设置 → 模型」：`llm.base_url` / `llm.api_key` / `llm.model` 明文存于本地 SQLite，worker 启动和 `settings.update` 后写入进程环境变量；字段留空回退启动时的环境变量。密钥只在本机使用。
- 成本显示：官方 Anthropic 端点用 SDK `costUsd` 按 `1 USD = 7.2 CNY` 固定汇率显示；DeepSeek 自定义端点按官方 token 单价估算（flash/pro 不同价、峰谷半价；`lib/deepseek-pricing.ts`），tooltip 标明「估算、以账单为准」；未知自定义模型显示「成本以账单为准」。DB/API 仍保存 USD。
- 执行日志内联高度 `clamp(360px,50vh,640px)`，右上角可展开为全屏日志，Esc 或「收起」返回。
- 所有请求经 `lib/bridge.ts` 的 `call`（解包 `{ok,value,error}`）；事件经 `onWorkerEvent`，在 `App.tsx` 按事件类型失效 React Query，任务详情另按 `taskId` 追加日志。
- 问题列表的「状态」列读取 worker 返回的 `taskStatus/latestTaskStatus`（`lib/issue-status.ts`）；视图计数仍用 `@devpilot/shared` 的 `stageOf`。UI 不推导任务状态，也不能自行改状态。
- 问题详情没有分段标签：六步 stepper（问题/方案/审批/修复/自测/完成）是唯一子导航。点击步骤后展示该步内容与执行日志；日志按状态事件切分，但只渲染 Agent 消息/工具/错误，状态行不展示。某一步没有 Agent 日志时不渲染日志区块；堆栈为空时不渲染折叠区。
- Agent 的 `result` 事件携带 `usage`（`modelUsage` 汇总）。步骤标题右侧显示该步成本/token，运行卡片底部显示整条任务累计成本/token；旧运行没有 usage 时 token 显示 `—`。
- 问题没有归档/恢复概念；有运行记录也能删除（有未结束任务时禁止），删除会一并清理任务记录与 worktree。
- 「复盘」是一级模块（`features/postmortems/`）：顶部按项目下拉与状态筛选，列表进入详情可编辑标题/摘要/正文；草稿可确认启用、已启用可停用、可删除。问题详情的「完成」步骤只显示当前任务的复盘卡片与生成/重试入口；项目编辑弹窗内是 `auto_summary` 开关。
- 样式：Tailwind v4 + `styles/tokens.css`，不新增零散 CSS 文件。组件基于 `@base-ui/react`、lucide、sonner、cmdk。

## 关键不变量

- 不改状态机以迁就 UI；不绕过审批；不在 renderer 写 SQL 或业务规则。
- 不重新引入归档/恢复；问题删除允许有运行记录，但运行中的任务必须先结束。
- 数据源按项目配置（项目编辑弹窗内），每个项目每个平台最多一条连接器；问题由同步产生，固定绑定到来源项目，不允许在问题详情里改绑。
- 不再提供手工新建问题入口；`issues.create` 通道已移除。
- Agent 权限是项目级配置（Bash/联网/Worktree），不要重新引入 OS 沙箱。
- Agent 不 commit/push/merge/checkout 用户分支，只在任务 worktree 内工作；**用户**可在任务完成后显式触发「合并到分支」（worker 执行本地 `git merge --no-ff`，不 push、不切换当前分支、不开 PR）。目标分支被主工作区 checkout 时要求工作区干净；否则在临时 worktree 里合并。冲突自动 `merge --abort` 回滚。
- 复盘不改变任务状态；`draft` / `archived` 永不进入规划索引；复盘 Agent 只读（Read/Grep/Glob），Plan 阶段放行的内存目录只读。
- 记忆投影结构固定为 `MEMORY.md` + `topics/` + `postmortems/`；索引硬上限：主题 10 条、原始复盘 20 条、总字数 ≤2800；主题记忆永远排在原始复盘之前。
- 时间戳统一 epoch ms INTEGER；SQLite WAL + `busy_timeout=5000`。
- 测试运行方式不要改成系统 Node（ABI 原因见上）。
- 首次启动会种入示例项目/问题/demo-repo（`app_settings.demo_seeded`），设置页可一键移除且不再自动种入。

## 官网

`website/` 是纯静态站点（HTML + CSS + JS），由 `.github/workflows/pages.yml` 在 `website/**` 变更推送 main 时发布到 GitHub Pages，不参与 `npm run build` 与测试。

```bash
python3 -m http.server 8766 --directory website   # 本地预览 http://127.0.0.1:8766
```

## 参考文档

- `docs/superpowers/specs/2026-11-26-ui-simplification-design.md`：当前壳层与问题列表的权威设计（单导航栈、无看板、无代理页、项目独立、统计在设置）。
- `docs/superpowers/specs/2026-11-26-devpilot-multica-refactor-design.md`：早期 UI 设计；多标签、看板、代理页部分已被上面的简化设计取代。
- `docs/superpowers/plans/2026-11-26-devpilot-mvp.md`：MVP 实施计划与全局硬约束。
- `docs/superpowers/specs/2026-11-27-verification-stage-design.html`：自测阶段的判定与展示契约（只看改动后退出码，baseline 仅记录）。
- `docs/superpowers/specs/2026-11-27-sentry-connector-design.md`：数据源模型、归一化与轮询调度。
- `docs/superpowers/specs/2026-11-28-project-autofix-design.md` 与 `docs/superpowers/plans/2026-11-28-project-autofix.md`：自动修复的入队条件、release 基线与预算。
- `docs/superpowers/specs/2026-11-28-task-merge-design.html` 与 `docs/superpowers/plans/2026-11-28-task-merge.md`：完成任务合并的错误码、回滚与清理规则。
- `.superpowers/sdd/2026-11-26-devpilot-mvp/progress.md`：逐任务决策记录（"Ruling"），解释为何用 child_process 而非 utilityProcess、为何 externalize 规则如此、哪些缺口被有意推迟。改架构前先读。
- `spikes/` 是历史实验脚本，不参与构建与测试。
