# DevPilot

macOS 本地桌面应用，跑通「Issue → 独立 worktree → Claude 生成 Plan → 人工审批 → 改代码 → 测试 → Diff」的修复闭环。

## 技术栈

- Electron 33 + React 18 + TypeScript（strict）
- SQLite（better-sqlite3，WAL）+ Drizzle
- `@anthropic-ai/claude-agent-sdk@0.3.332`（锁定版本）
- npm workspaces（不使用 pnpm），仅发布 macOS arm64

## 环境要求

- macOS arm64
- Node.js（版本需满足 Electron 33 的 Node 运行时）与 npm
- 可用的 Claude 凭据（真实 Agent 运行时需要）

**测试必须跑在 Electron 的 Node 里**：`better-sqlite3` 按 Electron ABI 编译，系统 Node 下加载会失败。测试脚本内部使用 `ELECTRON_RUN_AS_NODE=1 electron node_modules/vitest/vitest.mjs run`，不要改成 `npx vitest run`。

## 常用命令

```bash
npm run dev                                         # 本地开发（先 build:worker，再由 electron-vite 启动 Electron）
npm test                                            # 全量测试
npm test -- packages/core/test/transition.test.ts   # 单个文件或目录
npm run test:watch                                  # 监听模式
npm run typecheck                                   # tsc --noEmit，覆盖 src 与 test
npm run build:worker                                # esbuild 打包 worker + 复制 migrations
npm run build                                       # build:worker + electron-vite 构建 main/preload/renderer
npm run package:mac                                 # build + electron-builder → release/
```

生产构建产物：`npm run build` 后 `npx electron .`（根 `package.json` 的 `main` 指向 `apps/desktop/out/main/index.js`）。

打包自检：`npx electron . --self-test` 或 `release/mac-arm64/DevPilot.app/Contents/MacOS/DevPilot --self-test`。退出码 0 表示 SDK 原生 CLI 可执行、版本达标、只读 Plan 策略生效。

本地开发注意：worker 与 `packages/*` 不在 watch 内，改动后需重新执行 `npm run dev`。

## 目录结构

| 包 | 职责 |
|---|---|
| `packages/core` | 状态机、TaskManager、端口接口。不得 import electron/drizzle/fs |
| `packages/db` | SQLite/Drizzle 仓储、migrations |
| `packages/agent` | 只包 Claude SDK：runtime、policies、guards、FixPlan schema |
| `packages/git` | git CLI 封装：worktree、baseline、project 注册 |
| `packages/shared` | IPC/Zod、RPC 帧、派生阶段 `stageOf` |
| `packages/connectors` | Sentry 适配与轮询调度（已实现，未接入 worker） |
| `packages/knowledge` | 复盘事实包 / Markdown 渲染 / 存储与检索；复盘作业与物化在 worker |
| `apps/worker` | 装配所有包 + RPC + tick 调度 |
| `apps/desktop` | Electron main / preload / renderer |

## 架构速览

```
Renderer(React) --window.devpilot--> Preload --invoke--> Main
Main --stdio 单行 JSON RPC--> Worker(Electron as Node 子进程) --> SQLite / git / Agent SDK 子进程
Worker --event 行--> Main --devpilot:event--> Renderer
```

- **SQLite 单一写者**：只有 worker 打开数据库；main 绝不直连 DB，需要设置时走 `settings.get` RPC。
- Worker 用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` 启动，复用 Electron 的 Node（ABI 与 better-sqlite3 一致）。
- 协议为 `{kind:'call'|'reply'|'event'}` 一行一个 JSON；任何 handler 异常都回 error reply，不退出进程。

## 任务状态机

```
QUEUED → PREPARING → PLANNING → PLAN_REVIEW → EXECUTING → VERIFYING → COMPLETED
```

- 终态：`FAILED`、`CANCELLED`，无出边。
- 状态机唯一来源与所有状态写入的唯一入口：`packages/core/src/status.ts` 的 `TRANSITIONS` / `transition()`。
- 「重新修复」= `tasks.enqueue` 新建任务，不是状态回退。
- Worker 每 2 秒 tick，取最多 2 个非终态任务推进。

## 官网

`website/` 是纯静态官网（HTML + CSS + JS），由 `.github/workflows/pages.yml` 发布到 GitHub Pages。

```bash
python3 -m http.server 8766 --directory website   # 本地预览 http://127.0.0.1:8766
```

首次推送后，在仓库 Settings → Pages 将 Source 设为 GitHub Actions，站点地址为 `https://sunbridger.github.io/devpilot/`。

## 文档索引

- [`CLAUDE.md`](./CLAUDE.md)：面向开发者的项目说明（进程数据流、Agent 边界、IPC 契约、关键不变量），细节以它为准。
- [`docs/superpowers/specs/2026-11-26-ui-simplification-design.md`](./docs/superpowers/specs/2026-11-26-ui-simplification-design.md)：当前壳层与问题列表的权威设计。
- [`docs/superpowers/specs/2026-11-26-devpilot-multica-refactor-design.md`](./docs/superpowers/specs/2026-11-26-devpilot-multica-refactor-design.md)：早期 UI 设计（部分已被简化设计取代）。
- [`docs/superpowers/plans/2026-11-26-devpilot-mvp.md`](./docs/superpowers/plans/2026-11-26-devpilot-mvp.md)：MVP 实施计划与全局硬约束。

改动架构前先读上述文档。

## 已知边界与硬约束

- 不改状态机以迁就 UI；不绕过人工审批；不在 renderer 写 SQL 或业务规则。
- 不 commit/push/merge/checkout 用户分支；Agent 只在任务 worktree 内工作。
- Agent 权限是项目级配置（Bash / 联网 / Worktree），不引入 OS 沙箱。
- Agent 修改 `.gitignore` 直接判 `FAILED`；运行时要求 `claude_code_version >= 2.1.314`，否则 `CLI_TOO_OLD`。
- 同一 issue 只允许一个活跃任务（DB 部分唯一索引）。
- 时间戳统一 epoch ms INTEGER；SQLite WAL + `busy_timeout=5000`。
- 首次启动会种入示例项目/问题/demo-repo（`app_settings.demo_seeded`），设置页可一键移除且不再自动种入。
