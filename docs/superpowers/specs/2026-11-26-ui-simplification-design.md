# 工作台简化设计（去多标签 / 去看板 / 去代理页）

- 日期：2026-11-26
- 状态：待批准
- 范围：仅 renderer 导航与展示层；不改 IPC、数据库、状态机、worktree、Agent 策略

---

## 1. 意图

当前界面有三层多余的复杂度：

- 顶部多标签要求用户管理「打开过什么」，但这是单开发者、单窗口工作台。
- 看板与列表两套展示并存，看板列本质是任务阶段，列表已经能表达。
- 「代理」是一个独立模块，但 Claude Agent SDK 是应用内置能力，不是用户需要单独巡视的对象。

目标是把界面收成一个「列表为主、详情按需进入」的工作台，同时保留运行统计与收件箱。

---

## 2. 目标与非目标

### 目标

1. 删除多标签与标签持久化，改为单导航栈（问题列表 / 问题详情 / 收件箱 / 设置）。
2. 问题页只保留列表；删除看板、卡片、看板/列表切换。
3. 列表增加明确的「状态」列，覆盖 待处理 / 排队中 / 生成方案 / 等待审批 / 修复中 / 自测中 / 已完成 / 失败 / 已取消 / 取消中。
4. 删除代理页、rail 入口、最近运行列表。
5. 4 项运行统计移到「设置 → 运行统计」。
6. 顶部只保留 返回/前进、当前空间标题、搜索；rail 只留 通知 / 问题 / 项目 / 设置。
7. 项目管理从设置移到顶层「项目」模块；设置只保留 通知 / 外观 / 运行统计 / 关于。
8. 问题详情用六步 stepper 作为唯一子导航：点击步骤，下方展示该步的完成状态、内容和执行日志。
9. 移除归档/恢复概念：问题只有「无运行记录时可删除」，没有归档状态。

### 非目标

- 不改任务状态机、IPC 契约、SQLite、worktree、Agent 策略。
- 不改收件箱、设置、问题详情的内部功能。
- 不改视觉 token、颜色、字体、间距体系。
- 不做移动端或窄屏适配。
- 不保留多标签的滚动位置、标签恢复、中键关闭等能力。

### Anti-goals

- 为了「看起来更完整」保留代理页或最近运行列表。
- 用隐藏的标签栏伪装成单页。
- 在 renderer 复制状态派生规则；状态仍以 worker 返回的 `TaskStatus` 为准。

---

## 3. 导航模型

### 路由

```ts
type Route =
  | { kind: "issues"; filter: IssueFilter }
  | { kind: "issue"; id: string; section: "overview" | "run" | "changes"; taskId?: string }
  | { kind: "inbox"; filter?: InboxFilter }
  | { kind: "settings"; section?: string };
```

删除 `agent` 路由与 `IssueFilter.view`。

### 状态

```ts
type NavState = { route: Route; history: Route[]; index: number };
```

- 初始路由：`{ kind: "issues", filter: {} }`。
- `navigate(route)`：push，用于列表 → 详情、收件箱 → 详情、命令面板打开问题。
- `replace(route)`：替换当前项，用于问题筛选变化、详情内 section 切换、设置内 section 切换。
- `reset(route)`：清空历史，用于 rail 切换空间、命令面板打开某个空间。
- `back()` / `forward()`：移动 `index`。
- 不写 localStorage；旧键 `devpilot.tabs.v1` 直接忽略，不做迁移。

### 顶栏

- 删除标签条、标签关闭、`+` 新标签。
- 保留返回/前进箭头、当前空间标题（问题 / 收件箱 / 设置）、搜索按钮。
- 问题详情在顶栏仍显示「问题」；完整标识与标题由详情页头部展示。

### 快捷键

- 保留 `⌘K` 搜索、`⌘[` 后退、`⌘]` 前进。
- 删除 `⌘T`、`⌘W`、`⌘1…9`。

---

## 4. 问题列表

列顺序：

| 状态 | 标识 | 标题 | 严重度 | 项目 | 出现 | 最近出现 |
|---|---|---|---|---|---|---|

- 原「图标列」与「阶段列」合并为一个「状态」列：图标 + 文本。
- 状态文本规则（纯函数，单测覆盖）：
  1. `cancelRequested` → 取消中
  2. `latestTaskStatus` 存在且非 CANCELLED → 对应 `TASK_LABEL`
  3. `latestTaskStatus === "CANCELLED"` → 已取消
  4. 否则 → 待处理
- 图标由 `stageOf(latestTaskStatus)` 派生；CANCELLED 传 `cancelled`。
- 删除标题旁的「待审批」「上次已取消」徽标，状态列已表达。
- 排序保持：严重度、最近出现。
- 点击整行进入问题详情（push）。
- 删除看板/列表切换控件；`IssuesView` 只渲染 `IssueList`。
- 问题筛选改为表格上方的 tab（全部问题 / 待审批 / 运行中 / 待处理 / 已完成 / 失败），删除左侧过滤面板。
- 通知筛选同样改为表格上方的 tab（全部 / 待审批 / 已完成 / 失败）。
- 问题表格新增项目筛选下拉，与严重度下拉同级；下拉使用自绘弹层（Base UI Select），不使用浏览器原生 select。
- 选中的 tab 存 localStorage（`devpilot.issues.tab` / `devpilot.inbox.tab`）；切回模块或重启后恢复，不再回到「全部」。

### 4.1 问题详情

- 删除「概览 / 修复运行 / 改动」分段与路由 `section`。
- 详情顶部是六步 stepper：问题 / 方案 / 审批 / 修复 / 自测 / 完成。
  - 默认选中当前任务所处步骤；用户点击后固定在该步骤，切换任务时重置。
  - 每步显示状态：已完成 / 进行中 / 失败 / 已取消 / 未开始。
  - 选中态：不加底色，标签加粗为 ink，并在标签下显示 accent 短下划线（主流 tab 式步骤条）。
  - rail 当前模块也用 `accent-soft` + accent 文案，不使用深色块。
  - 有 Agent 消耗的步骤在标题右侧显示该步成本/token；运行卡片底部显示整条任务的累计成本/token。
  - 成本/token 来自 `result` 事件的 `modelUsage` 汇总；旧运行没有 usage 时只显示成本，token 显示 `—`。
- 点击步骤后，下方展示该步内容与执行日志：
  - 问题：描述、堆栈；只展示当前运行，不提供历史运行切换。
  - 右侧属性栏保留：严重度（只读）、项目（只读）、来源、出现次数、创建时间、来源链接与 worktree。严重度与项目绑定关系可在「编辑问题」弹窗修改；项目变更只影响后续运行。
  - 「工作区」卡片展示改动分支：Worktree 模式为 `devpilot/<taskId8>`；直接模式通过 `projects.health` 读取项目当前分支，可点击复制。
  - 成本 UI：官方 Anthropic 端点按 `1 USD = 7.2 CNY` 估算；DeepSeek 自定义端点按官方 token 单价估算（`deepseek-flash` / `deepseek-v4-pro`，峰谷半价；见 `apps/desktop/src/renderer/lib/deepseek-pricing.ts`），并标注「估算、以账单为准」；未知模型显示「以账单为准」。
  - 执行日志默认高度 `clamp(360px,50vh,640px)`，可展开为全屏并通过 Esc / 收起返回。不重复展示状态、任务号、尝试次数、成本等已出现在运行卡片/stepper 里的信息；删除「复制标识」。
  - 方案：完整方案（摘要、根因、拟改文件、步骤、测试计划、风险）。
  - 审批：审批状态；待审批时提供批准 / 驳回。
  - 修复：修复阶段状态与执行日志。
  - 自测：baseline / test 退出码与输出、执行日志。
  - 完成：终态、错误、Diff、已批准方案摘要；失败时提示失败发生在哪一步。
- 日志按状态事件切分（`eventsForStep`）：进入某一步后的日志属于该步，直到下一个状态切换；失败/取消的终态事件与后续错误日志留在失败步骤。
- 日志流只保留 Agent 消息、工具调用/结果与错误；状态行、会话开始/结束行和筛选器不展示。
- 某一步没有 Agent 日志时不渲染「执行日志」区块。问题步骤在 `QUEUED` / `PREPARING` 时改为展示「正在准备 worktree」提示。
- 问题描述区的堆栈为空（`null`、空数组/对象）时不渲染「堆栈 / 日志」折叠区。
- 失败步骤：worker 在转 `FAILED` 时保留当前 `task.step`；旧数据（`step` 为空）按事件日志里最后一个非终态状态推断。
- 归档/恢复移除：删除 `issues.archive`、`archived_at`、UI 菜单与属性栏入口；问题仅在无运行记录时可删除。

---

## 5. 代理统计

- 删除 `features/agents/agent-view.tsx`、`agent` 路由、rail 代理入口、命令面板「打开代理」。
- 设置新增分区「运行统计」，复用 `agent.status` 的 `last7d`：
  - 近 7 天运行
  - 成功率
  - 平均耗时
  - 总成本
- 不保留「最近运行」列表；单次运行详情在问题详情里。
- 「关于」保留 SDK / CLI / 数据库 / worktree 信息。

## 5.1 项目模块

- 新增顶层路由 `projects`，rail 位置在「问题」下面。
- 项目注册、编辑、启停、示例移除从设置迁到 `features/projects/projects-view.tsx`。
- 设置移除「项目」分区。
- 项目页不再显示左侧列表，项目在页面内注册、编辑、启停。
- 问题页不再显示项目树；项目筛选放在表格上方的下拉中，与严重度筛选同级。

---

## 6. 文件变更

- 以 `app/navigation.ts` 替换 `app/tabs.ts`（路由类型、导航 reducer、hook）。
- 新增：`features/projects/projects-view.tsx`、`components/ui/section-card.tsx`、
  `features/runs/run-steps.tsx`、`features/runs/step-model.ts`、`features/issues/issue-overview.tsx`。
- 删除：`features/issues/board.tsx`、`features/issues/issue-card.tsx`、
  `features/agents/agent-view.tsx`、`features/runs/run-section.tsx`。
- 修改：`App.tsx`、`components/shell/title-bar.tsx`、`rail.tsx`、`nav-panel.tsx`、
  `components/command/command-palette.tsx`、`features/issues/issues-view.tsx`、
  `features/issues/issue-list.tsx`、`features/issues/issue-detail-view.tsx`、
  `features/issues/actions.ts`、`features/issues/issue-create-dialog.tsx`、
  `features/inbox/inbox-view.tsx`、`features/settings/settings-view.tsx`、
  `lib/queries.ts`、`lib/labels.ts`。
- 新增测试：导航 reducer（push/replace/reset/back/forward）与状态文本纯函数。
- 不新增依赖。

---

## 7. 验证

- `npm run typecheck`、`npm test` 全绿（含新增纯函数测试）。
- `npm run dev` 手工检查：
  - 顶部没有标签条；rail 只有 通知 / 问题 / 项目 / 设置。
  - 问题与通知的筛选 tab 直接位于表格上方，左侧没有过滤面板。
  - 问题页只有列表；无看板/列表切换；状态列覆盖各种状态。
  - 列表 → 详情 → 返回；收件箱 → 详情 → 返回收件箱。
  - 项目页可注册/编辑/启停项目；设置里不再有项目分区。
  - 设置 → 运行统计显示 4 项；无最近运行列表。
  - 问题详情没有分段标签；点击六个步骤可在该步内容与日志之间切换。
  - 问题列表与详情没有归档/恢复入口。
  - `⌘K` 可打开问题/收件箱/项目/设置；`⌘[` / `⌘]` 可后退/前进。

---

## 8. 风险与对策

| 风险 | 对策 |
|---|---|
| 通知深链在任意空间打开详情，返回目标不明确 | `navigate` push，返回回到来源页面；不做跨空间重置 |
| 旧标签 localStorage 指向已删除的代理页 | 不读取旧键，直接忽略 |
| 状态列与看板派生规则不一致 | 状态只读 worker 返回的 `latestTaskStatus`，渲染层不推导任务状态 |
| 设置统计查询在每次进入设置时重新拉取 | React Query 缓存；`agent.status` 已有 10 秒轮询，保持不变 |
| 删除看板后筛选「运行中」等视图仍需可用 | 视图筛选保留，列表按 `statuses/stage` 过滤 |

---

## 9. 后续变更：项目级 Agent 权限与 Worktree（2026-11-26）

### 目标

- 移除 Execute 阶段的 OS 沙箱，改由项目级权限控制 Agent 能力。
- 新建问题必须绑定项目；创建弹窗展示该项目的 Agent 权限。
- Worktree 成为项目级开关，默认关闭；关闭时直接修改项目工作区。

### 数据

`projects` 新增三列（迁移 `0004_project_agent_permissions.sql`）：

- `allow_bash INTEGER NOT NULL DEFAULT 1`
- `allow_network INTEGER NOT NULL DEFAULT 1`
- `use_worktree INTEGER NOT NULL DEFAULT 0`

工具固定为 Read / Edit / Write / Grep / Glob；`allow_bash` 为真时追加 Bash。

### 执行策略

- 删除 `buildExecuteOptions` 中的 `sandbox` 配置。
- 保留 `blockReadsOutsideWorkingDirectories` / `blockWritesOutsideWorkingDirectories`、path guard、git 只读白名单、凭据路径钩子。
- `allow_bash=false` 时不提供 Bash 工具并加入 disallowedTools。
- `allow_network=false` 时通过 PreToolUse 钩子尽力拦截常见联网命令（无沙箱后无法 OS 级强制）。
- `allow_network` 默认允许。
- Plan 与 Execute 都加载 `user/project/local` 设置源，等同于在该项目目录运行 Claude Code：项目与用户 CLAUDE.md、`.claude/settings.json` hooks 都会生效；嵌套模块 CLAUDE.md 由 CLI 在访问对应目录时加载。

### Worktree

- `use_worktree=false`：Agent cwd 为项目路径；baseline/diff 仍用临时 `GIT_INDEX_FILE`；不创建分支。
- `use_worktree=true`：沿用 `<userData>/worktrees/<taskId>` + `devpilot/<taskId8>` 分支。
- 「在 Finder 打开工作区」由 `tasks.workspace` 解析实际路径，兼容两种模式。

### 新建问题

- `projectId` 必填；worker 返回 `PROJECT_REQUIRED` / `PROJECT_NOT_FOUND`。
- 项目下拉只列启用项目；没有项目时禁用创建并提示先去项目模块注册。
- 选中项目后展示权限摘要：Bash、联网、Worktree、允许的工具。

### 风险

- 无 OS 沙箱后 Bash 能力显著增强；文件工具仍有 path guard，但 Bash 的越界访问只能靠钩子尽力拦截。
- 关闭 Worktree 时 Agent 直接修改用户工作区；baseline 之后才计入 Diff，用户并发修改可能被包含。
