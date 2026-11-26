# DevPilot 桌面端重构设计（参考 multica 设计语言）

- 日期：2026-11-26
- 状态：已批准并实施（2026-11-26）
- 范围：渲染层整体重写 + 支撑 UI 的数据/IPC 补齐
- 不改变：任务状态机、worktree 隔离、Agent 策略、SQLite 持久化语义

---

## 1. 意图与原因

DevPilot 已经具备一条可运行的闭环：Issue → 独立 worktree → Claude 生成 Plan → 人工审批 → 修改代码 → 自测 → Diff → 完成。问题在界面：224px 单侧栏、纯文本列表、任务详情与问题割裂、`notify()` 定义后从未调用、关键数据（任务关联的问题、项目、耗时、成本）没有暴露。它现在是一个“功能验证界面”，不是每天愿意打开的产品。

这次要把同一套流程包装成成熟的桌面工作台。视觉与信息架构参考 multica 的 Linear 式结构：

- 顶部：自绘标题栏 + 多标签页
- 左侧：图标 rail + 二级导航（视图 / 项目树）
- 主区：看板 / 列表切换
- 详情：正文 + 右侧属性栏
- 代理/运行：实时状态、阶段时间线、历史运行
- 提醒：系统通知 + 应用内收件箱 + Toast

为什么是 multica：这些结构恰好覆盖「问题 → 方案 → 审批 → 修复 → 自测 → 提醒完成」的每一段，而不是为了好看加一层壳。

**法律边界**：multica 是 source-available，不是 OSI 开源。只借鉴设计语言、布局规律和交互模式，不复制源码、图标、品牌资产或文案。

---

## 2. 用户与使用场景

单一开发者在 macOS 本地使用：

- 一天内多次回到应用，查看哪些问题待处理、哪个计划待审批、哪个任务在跑、哪个失败。
- 手工录入刚发现的问题，或从示例项目开始；示例数据可随时移除。
- 从问题进入修复后，会来回切换多个问题；不希望每次返回都丢失上下文和滚动位置。
- 审批时必须看到根因证据、改动文件、测试计划，才敢点“批准”。
- 任务完成/失败/待审批时，希望即使窗口在后台也能被提醒。
- 失败后需要知道失败在哪一步、错误是什么、能否重新开始。

---

## 3. 目标与非目标

### 目标

1. 一个窗口内完成全流程，问题、运行、方案、Diff 始终在同一上下文里。
2. 每个阶段都能看到“现在在哪、发生了什么、我能做什么”。
3. 待审批 / 完成 / 失败在 1 秒内被感知，并且可追溯到具体问题。
4. 视觉与交互达到成熟产品密度：统一 token、清晰层级、稳定动效、键盘可达。
5. 所有展示来自真实 SQLite 数据；示例数据明确标记、只种一次、可一键移除。
6. 支持手工建单、编辑、归档，让工作台从第一天就能接真实问题。

### 非目标（本期不做）

- 多人协作、账号、云同步、权限。
- Chat / 对话面板（没有对话后端）。
- Sentry 定时拉取与连接器配置（`packages/connectors` 存在但未接入 worker）。
- 评论、@提及、附件、订阅。
- 知识库 / 复盘库入口（保留包与表，不进入导航）。
- 看板拖拽改变状态（状态机受审批约束，拖拽会绕过审批）。
- Windows / Linux 发布。
- 移动端 / 响应式窄屏。

### Anti-goals（即使“看起来更像 multica”也不做）

- 用假运行、假成功率、假头像填满页面。
- 为了还原 multica 加 Chat、Autopilot、协作等无后端功能。
- 把审批做成可拖拽或一键跳过。
- 重写状态机、worktree、Agent 策略来迁就 UI。
- 在 UI 里直接写 SQL 或复制业务规则。

---

## 4. 约束

- **现有架构**：Electron main（窗口 / IPC / 通知）+ worker 子进程（`ELECTRON_RUN_AS_NODE`，全部业务）+ SQLite（WAL）+ Drizzle + `@anthropic-ai/claude-agent-sdk@0.3.332`。
- **状态机唯一来源**：`packages/core/src/status.ts` 的 `TRANSITIONS`，UI 只能展示和请求动作，不能自行改状态。
- **单一写者**：SQLite 只由 worker 打开；main 不直连数据库，通知设置等通过 RPC 获取。
- **平台**：macOS arm64 优先，Electron 33。
- **数据**：本地 SQLite，无网络请求；所有查询经 worker RPC。
- **依赖**：新增依赖需与现有 Vite/React 18/Electron 33 兼容。
- **测试**：`better-sqlite3` 当前按 Electron ABI 编译，系统 Node 下 30 个测试失败；重构必须恢复测试基线。
- **可访问性**：键盘可达、焦点可见、对比度 AA、`prefers-reduced-motion` 生效。
- **命名**：产品名保持 DevPilot；标识、图标、文案为自有资产。

---

## 5. 方案选择

### 5.1 三条路线

| 路线 | 内容 | 优点 | 代价 |
|---|---|---|---|
| A. 对齐 multica 技术栈 | Tailwind v4 + Base UI + shadcn 风格组件 + lucide + sonner + cmdk + motion + 可拖拽面板 | 弹层、焦点、动效、命令面板等“产品感”原语直接可用；看板/标签/属性栏组合成本最低 | renderer 样式体系重写；约 8 个新依赖；现有 CSS 与两个组件测试迁移 |
| B. 纯 CSS + 交互原语 | Base UI/Radix + lucide + sonner + cmdk，tokens 手写 CSS | 改动面小，构建稳定 | 看板、标签条、属性栏、拖拽、悬浮预览全部手写，细节密度慢 |
| C. 纯手写 | 零新依赖 | 完全可控 | 最慢，焦点/弹层/动效最容易“像但不对” |

**选择 A**（用户已确认）。产品感一半来自菜单、悬浮卡、焦点环、弹层动效这些原语；手写它们是最不划算的工作量。

### 5.2 技术栈

运行时依赖：

- `@base-ui/react`：可访问的弹层、菜单、下拉、Tooltip、Dialog、Tabs。
- `@tanstack/react-query`：按 tab 共享缓存，事件驱动失效。
- `class-variance-authority`、`clsx`、`tailwind-merge`：组件变体与类名合并。
- `lucide-react`：图标。
- `sonner`：Toast。
- `cmdk`：⌘K 命令面板。
- `motion`：面板/卡片/Toast 动效（尊重 reduced motion）。
- `react-resizable-panels`：导航/列表/详情/属性栏拖拽与折叠。
- `react-markdown` + `remark-gfm`：Issue 描述、方案文本渲染。
- `react-virtuoso`：日志与时间线虚拟滚动。
- `@fontsource-variable/inter`、`@fontsource-variable/geist-mono`：UI 与等宽字体。

开发依赖：

- `tailwindcss@4`、`@tailwindcss/vite`。

明确不引入：`@dnd-kit/*`（看板不做拖拽）、`shiki`（首版 Diff 用手写高亮，后续再加）、React Router（用轻量 tab store）。

---

## 6. 信息架构

```
┌ macOS 红绿灯   ← →   [问题] [DEV-12 修复空指针] [+]                ⌘K  ┐
├──────┬────────────────┬─────────────────────────────────────────────┤
│ rail │ 二级导航        │ 当前标签页内容                                │
│      │                │                                             │
│ 收件箱│ 视图            │  页面标题 / 视图切换 / 筛选                    │
│  3   │  待审批    2    │                                             │
│ 问题 │  运行中    1    │  看板 / 列表 / 详情 / 运行 / 代理 / 设置        │
│ 代理 │  全部问题  9    │                                             │
│      │  已完成    5    │                            右属性栏（详情页）│
│      │ 项目     +新建  │                                             │
│      │  管理后台  7    │                                             │
│      │  支付服务  2    │                                             │
│      │                │                                             │
│ ⚙ 设置│                │                                             │
└──────┴────────────────┴─────────────────────────────────────────────┘
```

### 6.1 左 rail（64px，图标 + 11px 标签）

1. **收件箱**：待审批、完成、失败提醒；带未读数。
2. **问题**：看板/列表；默认入口。
3. **代理**：Claude 运行时状态、当前运行、最近运行、成功率。
4. 底部 **设置**。

不做 Chat、自动化和知识库入口。项目放在问题区的二级导航里（与 multica 一致），不占 rail。

### 6.2 二级导航（248–288px，可拖拽/折叠）

- **视图**：待审批、运行中、全部问题、已完成。每项带计数。
- **项目**：项目树，显示项目名、未完成问题数；点击筛选。末尾“管理项目”。
- **新建问题**：视图区标题右侧 `+`，打开建单弹窗。
- **严重度**：临界 / 高 / 中 / 低 / 信息 快捷筛选（放在视图下方或筛选菜单）。
- 折叠后 hover 出现 peek 浮层，不改变主区宽度跳变。

### 6.3 标签页

- 每个打开的问题/代理/设置页是一个标签。
- 标签可关闭、可中键关闭；溢出横向滚动，两端渐隐。
- 每个标签独立保存导航历史和滚动位置。
- 重启后恢复上次标签（localStorage，带 schema 版本）。
- `⌘1…9` 切标签，`⌘W` 关闭，`⌘T` 打开命令面板，`⌘[` / `⌘]` 前进后退，`⌘K` 命令面板。

### 6.4 视图切换

问题页支持 **看板 / 列表** 两种展示，选择按用户持久化。

---

## 7. 设计语言

### 7.1 表面层级

- `app-shell`：最外层窗口与 rail，稍暗的中性灰。
- `page-canvas`：主内容底，近白。
- `surface`：卡片、列、详情正文。
- `surface-hover` / `surface-selected`：悬停与选中。
- 边框为 1px 发丝线；阴影只用于浮层，列表与卡片不堆阴影。

### 7.2 颜色

- 主按钮：近黑 `ink`，不使用大面积品牌色。
- 强调色：单一蓝色，仅用于焦点环、链接、选中标记。
- 代理标识：琥珀色小标记（自有图形），用于“正在工作”和运行状态。
- 语义色：
  - 待处理 / 排队：中性灰，虚线圆环
  - 方案待审：琥珀
  - 修复中：蓝色
  - 自测中：紫色
  - 已完成：绿色
  - 失败：红色
  - 已取消：灰，斜线
- 严重度：临界红、高橙、中黄、低蓝、信息灰。
- 浅色为默认；dark tokens 同步落地，设置里可切换。

### 7.3 字体与排版

- UI：`Inter Variable` + 系统中文字体链（PingFang SC / Microsoft YaHei / Noto Sans CJK SC）。
- 等宽：`Geist Mono Variable`（Diff、日志、ID、时间）。
- 字号阶梯：11 / 12 / 13 / 14 / 16 / 18 / 20 / 24，禁止半像素字号。
- 行高：11→15、12→16、13→18、14→20、16→24、18→28、20→28、24→32。
- 字重：常规 400、强调 500、标题 600；不使用 700+。
- 数字使用 tabular-nums。

### 7.4 尺寸与间距

- 4px 网格。
- 标签栏 40px；工具栏 40px；列表行 32px；看板卡片内边距 12px。
- rail 64px；二级导航 248–288px；右属性栏 280px。
- 圆角：4 / 6 / 8 / 12；rail 项 10px，卡片 8px，弹层 12px。

### 7.5 动效

- 面板折叠 220ms；弹层进出 100ms；悬停 120ms。
- 曲线：进入 `cubic-bezier(0.23, 1, 0.32, 1)`，退出 `ease`。
- 只动 `opacity`、`transform`、`background-color`；不动布局尺寸。
- `prefers-reduced-motion` 时全部瞬时。

### 7.6 图标

- lucide，16px，stroke 1.75；状态与严重度用自绘 SVG（圆环/扇形/勾/叉），保证 14px 下清晰。

### 7.7 品牌

- 自有 mark：圆角方块 + 终端提示符/扳手组合，不用 multica 的星形。
- 文案：中文为主，技术名词保留英文（Plan、Diff、Worktree、Agent）。

---

## 8. 屏幕规格

### 8.1 窗口与标题栏

- `BrowserWindow` 改为 `titleBarStyle: 'hiddenInset'`，红绿灯位置 16/14。
- 标题栏 40px：左红绿灯留白 → 后退/前进 → 标签条 → 右侧命令面板按钮。
- 空白区 `-webkit-app-region: drag`；所有可点区域 `no-drag`。
- 全屏时隐藏红绿灯留白，标签条左移。
- 窗口最小 960×640，默认 1360×880。

### 8.2 收件箱

- 分组只有三类：**待审批 / 已完成 / 失败**。
- 行：状态图标、问题标识与标题、项目、时间、未读点。
- 点击：打开对应问题标签并定位到“修复”区；行标记已读。
- 顶部：“全部标为已读”。
- 空态：留白 + “没有需要处理的通知”。

### 8.3 问题看板

列（从左到右）：

1. **待处理**：无任务，或任务 `QUEUED`/`PREPARING`。
2. **方案待审**：`PLANNING`（生成中）/ `PLAN_REVIEW`（可审批）。
3. **修复中**：`EXECUTING`。
4. **自测中**：`VERIFYING`。
5. **已完成**：`COMPLETED`。
6. **失败**：`FAILED`。

- `CANCELLED` 不单独成列：派生阶段时忽略已取消任务，回退到最近一个非取消任务；没有则回到“待处理”，卡片显示“已取消”徽标。
- 列头：状态图标、名称、计数、`…`（排序/隐藏）。“待处理”列额外有 `+` 新建问题；其他列不提供 `+`，避免一键触发 Agent。
- 卡片：问题标识（`DEV-12`）、标题（最多两行）、严重度、项目、出现次数、更新时间；运行中显示代理标记与阶段；待审批显示“等待审批”徽标；失败显示错误码。
- 卡片操作（hover / `…`）：打开、开始修复、重新修复（终态后）、审批、取消、复制标识。
- **不可跨列拖拽**：状态推进必须经过开始修复/审批，避免绕过审批与状态机。
- 列内滚动，列宽 300px，列间距 12px。
- 空列保留为视觉锚点，不隐藏。

### 8.4 问题列表

表格式行，列：状态、标识、标题、严重度、项目、出现次数、最近出现、当前阶段、更新时间。

- 行悬停高亮；单击打开标签；`⌘` 点击新标签。
- 列头可排序（严重度、最近出现、更新时间）。
- 首版不做列宽拖拽与自定义列。

### 8.5 问题详情

布局：主区自适应 + 右侧属性栏 280px（可折叠）。

- **头部**：面包屑（项目 / 问题）、标识 `DEV-12`、标题、操作区（开始修复 / 重新修复 / 取消 / 更多）。
- **主区分段**：`概览 | 修复运行 | 改动`
  - 概览：Markdown 描述、堆栈（可折叠、等宽、复制）、时间线（问题与任务事件）。
  - 修复运行：阶段 stepper、计划审阅、实时日志、自测结果、失败详情。
  - 改动：文件树 + 逐文件 Diff、统计（+/-）、复制 patch。
- **右属性栏**：
  - 状态（按 §10.6 派生）
  - 严重度
  - 项目（可改绑定）
  - 来源（Sentry / 手工）
  - 出现次数
  - 首次 / 最近出现
  - 当前运行：阶段、尝试次数、耗时、成本、worktree 分支
  - 操作：打开 worktree、复制 Diff
- 无任务时，“修复运行/改动”显示空态与“开始修复”引导。
- 手工问题支持编辑标题、描述、严重度、项目、来源链接；不支持评论输入。

### 8.6 修复运行

- **六阶段 stepper**：问题 → 方案 → 审批 → 修复 → 自测 → 完成。
  - 每段显示状态（未开始 / 进行中 / 完成 / 失败）、耗时。
  - 失败时当前段红色，后续段灰色；显示错误码与可读消息。
- **方案审阅**（`PLAN_REVIEW`）：
  - 摘要、根因（含置信度）、证据 `file:line — why`、**拟改文件**（`plan.files`，不是真实 Diff）、步骤、测试计划、风险。
  - 主按钮“批准并执行”，次按钮“驳回”，驳回必须填写理由。
  - 批准/驳回期间禁用并显示 loading；错误用 Toast 呈现。
  - 计划阶段是只读的，此时不存在代码改动；不展示 Diff。
- **实时日志**（`EXECUTING`）：
  - 结构化渲染：助手文本、工具调用（名称 + 参数摘要，可展开）、工具结果（默认折叠）、错误。
  - 顶部：自动滚动开关、按类型筛选、跳到最新。
  - 虚拟滚动；空态显示“等待 Agent 输出”。
- **自测结果**（`VERIFYING` / 完成）：
  - 展示修改前 `baseline` 与修改后 `test` 两次命令的：退出码、耗时、原始输出。
  - 判定只基于退出码：baseline 非 0 且 test 为 0，标记“根因已验证”；其余标记“可疑”。
  - 首版不解析测试框架的失败用例列表；输出原样展示、可折叠、可复制。
  - 失败时可“重新修复”（新建任务）或回问题页调整。
- **Diff**：
  - 文件列表（状态 A/M/D、+/- 行数），点击跳转。
  - 统一 Diff：行号、红绿底、等宽字体；超大文件折叠并提示。
- **取消**：
  - `QUEUED` / `PLAN_REVIEW` 立即转 `CANCELLED`。
  - 运行中写入 `cancel_requested_at`，UI 显示“取消中”，在下一个步骤边界转 `CANCELLED`。
  - 取消请求持久化；应用重启后仍会在阶段边界生效。
  - 首版不硬杀 Agent 进程。

### 8.7 代理页

- 顶部：代理身份（DevPilot Agent）、运行时（Claude Agent SDK）、CLI 版本、当前状态（空闲 / 方案中 / 修复中 / 异常）。
- 当前运行：问题、阶段、已运行时间、打开。
- 最近运行：问题、阶段结果、耗时、时间；点击打开。
- 近 7 天：运行数、成功率、平均耗时、总成本（来自真实 `agent_tasks`，无数据则显示 `—`）。
- 运行时配置只读展示；不提供模型/预算编辑（首版）。

### 8.8 设置

分节：

- **项目**：注册（名称、路径、默认分支）、编辑、启用/停用；显示路径与命令配置是否齐全。
  - 示例项目卡片：标记“示例”，提供“移除示例数据”（删示例问题、任务、worktree、demo 仓库；二次确认）。
- **通知**：总开关；待审批 / 完成 / 失败三类分别开关。首版不做定时免打扰。
- **外观**：浅色/深色/跟随系统、界面密度（舒适/紧凑）。
- **关于**：版本、数据库路径、worktree 根目录、Claude CLI 版本、复制诊断信息。

### 8.9 命令面板（⌘K）

- 分组：问题（按标识/标题搜索）、项目、动作（新建问题、新建项目、打开设置、全部标为已读）。
- 键盘上下选择、回车执行、Esc 关闭；无结果空态。
- 从任意标签打开结果时复用已有标签，不产生重复。

### 8.10 通知、收件箱与 Toast

- **触发点**：进入 `PLAN_REVIEW`（待审批）、`COMPLETED`、`FAILED`。
- **系统通知**：主进程调用 `Notification`；点击聚焦窗口并打开对应问题标签。当前 `notify()` 未被调用，需要真正接线。
- **应用内收件箱**：写入 `inbox_items`，未读数显示在 rail 徽标与 Dock badge。
- **Toast**：窗口在前台时显示；同一任务同类提醒 60 秒内去重。
- **设置读取**：主进程在弹通知前通过 worker RPC 读取通知开关（缓存 30 秒）；main 不直连 DB。
- 通知失败（权限未授予）不阻塞流程，收件箱仍记录。

---

## 9. 流程与 UI 映射

| 用户阶段 | 任务状态 | 主要界面 | 可用动作 | 提醒 |
|---|---|---|---|---|
| 问题 | 无任务 / `QUEUED` | 问题看板“待处理”、问题详情 | 新建/编辑问题、绑定项目、开始修复、取消排队 | — |
| 方案 | `PREPARING` / `PLANNING` | 详情“修复运行”、stepper、实时日志 | 查看 | — |
| 审批 | `PLAN_REVIEW` | 详情方案审阅、收件箱“待审批” | 批准、驳回、查看拟改文件 | 系统通知 + 收件箱 + Toast |
| 修复 | `EXECUTING` | 详情“修复运行”、日志流、代理标记 | 查看、请求取消 | — |
| 自测 | `VERIFYING` | 详情自测卡、stepper | 查看 | — |
| 提醒完成 | `COMPLETED` / `FAILED` | 详情“改动/失败”、收件箱 | 查看 Diff、复制 patch、重新修复（新任务） | 系统通知 + 收件箱 + Toast |

**重试规则**：`FAILED` / `CANCELLED` 是终态，`TRANSITIONS` 不新增出边。“重新修复”调用 `tasks.enqueue` 创建一个**新任务**：新 worktree、重新生成方案、重新审批。旧任务与旧 Diff 保留为历史。

---

## 10. 数据、状态与 IPC

### 10.1 渲染层状态

- **Tab store**：轻量 `useSyncExternalStore`，不引 React Router。结构：
  ```ts
  type Route =
    | { kind: "inbox" }
    | { kind: "issues"; view: "board" | "list"; filter?: IssueFilter }
    | { kind: "issue"; id: string; section: "overview" | "run" | "changes" }
    | { kind: "agent" }
    | { kind: "settings"; section?: string };
  type Tab = {
    id: string; route: Route; title: string;
    history: Route[]; historyIndex: number;
    scroll: Record<string, number>;
  };
  ```
- **React Query**：`issues.list/detail`、`tasks.list/detail`、`task.events`、`inbox.list`、`projects.list`、`agent.status`。
- **事件流**：worker 推送 `task_event` / `inbox_event`；renderer 按 `taskId` 失效对应 query，并追加日志；不再“每来一条事件重取整个快照”。

### 10.2 IPC 契约新增/修改

新增通道（全部经 `packages/shared/src/ipc.ts` 的 Zod 校验）：

- `issues.create`：手工建单；字段 `title`（必填）、`descriptionMd`、`severity`、`projectId?`、`sourceUrl?`、`stackTrace?`；来源固定为 `manual`。
- `issues.update`：编辑标题/描述/严重度/来源链接/堆栈。
- `issues.archive`：归档（用于已有任务、不能直接删除的问题）。
- `issues.delete`：仅允许无任务的问题；有任务返回 `ISSUE_HAS_TASKS`，UI 改为“归档”。
- `issues.get`：详情（描述、堆栈、来源、计数、首次/最近、绑定、最新任务摘要）。
- `issues.bindProject`：绑定/解绑问题到项目。
- `issues.stats`：各视图计数（待审批/运行中/完成/失败）与项目未完成数。
- `issues.list`：新增 `q`（标识/标题搜索）、`archived` 过滤。
- `tasks.list`：join 问题标识/标题/严重度/项目，返回 `startedAt`、`finishedAt`、`attempt`、`costUsd`、`errorCode`。
- `tasks.get`：增加问题摘要、项目、审批记录、测试结果、错误、时间与成本。
- `tasks.cancel`：`QUEUED` / `PLAN_REVIEW` 立即取消；其余写 `cancel_requested_at`。
- `tasks.enqueue`：`projectId` 可选，缺省从绑定解析；无绑定返回 `PROJECT_UNBOUND`；同一 issue 已有活跃任务时返回该任务 ID（幂等）。
- `inbox.list`、`inbox.markRead`、`inbox.markAllRead`。
- `agent.status`：SDK 版本、CLI 路径/版本、当前运行、最近运行统计。
- `settings.get` / `settings.update`：通知开关等；main 通过该 RPC 读取，不直连 DB。
- `demo.remove`：移除示例项目、示例问题、相关任务与 worktree。
- `app.info`：版本、数据库路径、worktree 根目录。

保持现有：`issues.list`、`projects.list/register/update`、`tasks.approvePlan/rejectPlan`、`events.since`。

**不新增** `tasks.retry`：终态重试就是 `tasks.enqueue` 新建任务。

### 10.3 数据库迁移 `0002_ui_refactor.sql`

- 新表 `inbox_items`：
  ```sql
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('plan_review','completed','failed')),
  task_id TEXT REFERENCES agent_tasks(id) ON DELETE CASCADE,
  issue_id TEXT REFERENCES issues(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT,
  read_at INTEGER,
  created_at INTEGER NOT NULL
  ```
  索引 `(read_at, created_at DESC)`。
- `issues` 新增：
  - `issue_number INTEGER`（唯一索引），插入时在事务内取 `MAX(issue_number)+1`；展示为 `DEV-<n>`。
  - `archived_at INTEGER`；列表默认排除已归档。
  - 现有 demo 行回填 1–3。
- `agent_tasks` 新增 `cancel_requested_at INTEGER`；写入 `started_at` / `finished_at` / `cost_usd`（列已存在，目前未用）。
  - 部分唯一索引，保证同一 issue 只有一个活跃任务：
    ```sql
    CREATE UNIQUE INDEX ux_active_task_per_issue
      ON agent_tasks(issue_id)
      WHERE status NOT IN ('COMPLETED','FAILED','CANCELLED');
    ```
- 内置 `manual` 连接器：`connectors` 插入 `id='manual', type='manual', name='手工录入'`，供手工问题引用（`connector_id` 非空）。
- `task_step_runs.output` 约定：
  - `BASELINE_TESTS`：`{baseTree, exitCode, output, durationMs}`
  - `VERIFY_TESTS`：`{exitCode, output, durationMs}`
  - `COLLECT_DIFF`：`{patch, stat}`
- `app_settings`：通知开关、`demo_seeded`、`next_issue_number` 等键；标签与外观存 localStorage。

### 10.4 任务管理器改动

- 进入 `PLAN_REVIEW` / `COMPLETED` / `FAILED` 时，通过新端口 `inbox.add()` 写收件箱，并发出 `inbox_event`。
- `runOnce` 记录 `started_at`；终态记录 `finished_at`；Agent 返回的 `costUsd` 累加。
- 执行阶段前后都记录命令结果：`baseline` 与 `test` 的退出码、输出、耗时写入 step run output。
- **取消**：
  - worker 维护 `Map<taskId, AbortController>`；`runAgent` 增加可选 `signal`。
  - `cancel_requested_at` 持久化；每个步骤开始前检查，命中则转 `CANCELLED`。
  - `QUEUED` / `PLAN_REVIEW` 直接取消。
  - 重启后 tick 接管非终态任务，仍会看到取消标记。
- **重试**：`tasks.enqueue` 新建任务；状态机不改。新任务使用新的 worktree 路径（按新 taskId）。
- **去重**：`tasks.enqueue` 先查该 issue 的活跃任务；存在则返回其 ID，不创建第二个。
- **通知与业务解耦**：TaskManager 只写 `inbox_items`；主进程监听事件后读取设置并决定是否弹系统通知。
- **手工建单**：worker 使用 `issues` 仓储写入，`connector_id='manual'`，分配 `issue_number`；不经过 Sentry 归一化。

### 10.5 事件与失效

worker 事件统一为：

```ts
type WorkerEvent =
  | { type: "task_event"; taskId: string; event: TaskEvent }
  | { type: "inbox_event"; item: InboxItem }
  | { type: "task_changed"; taskId: string; status: TaskStatus };
```

主进程转发全部事件到 renderer；同时：

- `task_changed` 进入 `PLAN_REVIEW/COMPLETED/FAILED` → 读取通知设置 → 调用通知门控。
- `inbox_event` → Dock badge 更新。
- 通知点击 → 若窗口不存在则创建；发送 `devpilot:open-issue`。
- 设置缓存 30 秒；读取失败时默认允许通知（不阻塞流程）。

### 10.6 派生规则（看板、计数、收件箱共用）

**当前任务**：该 issue 最新一个非 `CANCELLED` 任务，按 `created_at DESC, id DESC`。若不存在，则为无任务。

| 当前任务状态 | 看板列 | 待审批计数 | 运行中计数 | 已完成计数 | 项目未完成 |
|---|---|---|---|---|---|
| 无任务 | 待处理 | 否 | 否 | 否 | 是 |
| `QUEUED` / `PREPARING` | 待处理 | 否 | 是 | 否 | 是 |
| `PLANNING` | 方案待审 | 否 | 是 | 否 | 是 |
| `PLAN_REVIEW` | 方案待审 | 是 | 否 | 否 | 是 |
| `EXECUTING` | 修复中 | 否 | 是 | 否 | 是 |
| `VERIFYING` | 自测中 | 否 | 是 | 否 | 是 |
| `COMPLETED` | 已完成 | 否 | 否 | 是 | 否 |
| `FAILED` | 失败 | 否 | 否 | 否 | 是 |

补充：

- 若最新任务为 `CANCELLED`，忽略它并回退到上一个非取消任务；没有则“待处理”，卡片显示“已取消”徽标。
- “全部问题”排除 `archived_at`；“已完成”不包含 `CANCELLED`。
- 收件箱“待审批”只对应 `PLAN_REVIEW`；完成/失败只对应 `COMPLETED`/`FAILED`。
- 同一 issue 只允许一个活跃任务；`tasks.enqueue` 幂等返回已有 ID。
- 所有计数按 issue 去重，不按任务条数。

---

## 11. 工程结构与迁移

```
apps/desktop/src/renderer/
  app/
    App.tsx                 # providers + shell
    providers.tsx           # QueryClient, Toast, Theme
    tabs/                   # tab store + 持久化 + 历史
  components/
    shell/                  # TitleBar, TabBar, Rail, NavPanel, Resizable
    ui/                     # Button, IconButton, Badge, Tabs, Tooltip,
                            # Menu, Dialog, Input, Select, Switch, Skeleton,
                            # EmptyState, StatusIcon, SeverityIcon, Avatar
    command/                # CommandPalette
  features/
    inbox/
    issues/                 # board, list, detail, properties, timeline, create-dialog
    runs/                   # stepper, plan review, log stream, verify, diff
    agents/
    settings/
  lib/
    ipc.ts                  # 类型化 call + query helpers
    queries.ts              # React Query keys/options
    format.ts               # 相对时间、耗时、字节、数字
  styles/
    tokens.css              # 颜色/字号/圆角/阴影/动效
    globals.css             # Tailwind + base
```

- `main.tsx` 引入 `globals.css` 与字体。
- `electron.vite.config.ts` renderer 增加 `tailwindcss()` 插件。
- 现有 `styles.css` 删除，样式全部走 Tailwind 工具类 + tokens；不允许再新增零散 CSS 文件。
- 品牌 mark 用内联 SVG，放 `components/shell/brand.tsx`。

### 11.1 测试基线修复

问题：`better-sqlite3` 按 Electron ABI 130 编译，vitest 用系统 Node ABI 127。

方案：测试统一用 Electron 自带的 Node 运行：

```json
"test": "ELECTRON_RUN_AS_NODE=1 electron node_modules/vitest/vitest.mjs run"
```

- 先做一个最小验证（`packages/db/test/migrations.test.ts`）确认 vitest 在该模式下可启动 worker；若不可行，退化为 `test:node`（纯单元测试）+ `test:db`（Electron-as-Node）两条命令。
- 不采用“测试前 rebuild 成 Node ABI、打包前再 rebuild 回 Electron ABI”，容易忘记且污染 CI。

### 11.2 测试范围

- 纯函数：派生规则（§10.6）、收件箱分组、命令面板过滤、tab 历史前进/后退、相对时间格式、标识格式化。
- 组件（RTL + 注入 API）：问题看板空态/计数、详情属性栏、方案审阅批准/驳回、自测结果（退出码对比）、建单弹窗校验、命令面板键盘。
- 回归：现有 `useTaskEvents`、通知门控、worker RPC、状态机测试保持通过。
- 手工视觉清单：浅/深色各页、窄窗口 960、长标题、空数据、失败态、2000 条日志滚动、通知点击、重启后取消生效。

---

## 12. 分阶段交付

| 阶段 | 内容 | 预估 |
|---|---|---|
| P0 基座 | Tailwind/tokens/字体/图标/基础组件；测试命令修复；旧样式移除 | 2–3 天 |
| P1 壳层 | 自绘标题栏、标签条、rail、二级导航、可拖拽面板、⌘K | 3–4 天 |
| P2 问题区 | 看板/列表、筛选、详情、属性栏、Markdown、手工建单/编辑/归档、项目绑定 | 5–6 天 |
| P3 修复流程 | stepper、方案审阅、结构化日志、自测结果、Diff、取消 | 4–6 天 |
| P4 闭环 | 收件箱、通知、Dock badge、代理页、设置、IPC/迁移、示例移除 | 3–4 天 |
| P5 打磨 | 动效、键盘、空态、深浅色、回归与打包验证 | 2–3 天 |

总计约 3.5–4.5 周。每个阶段结束必须 `npm run typecheck` + 测试通过 + 手工截图确认。

---

## 13. 风险与对策

| 风险 | 对策 |
|---|---|
| Tailwind v4 与 Electron 33/Vite 5 兼容性 | P0 先做最小页面验证，再批量迁移 |
| Base UI/浮层在 jsdom 中的行为 | 组件测试只测可见结果，不测动画；必要时 mock `matchMedia`/`ResizeObserver` |
| 数据缺口导致页面空壳 | 先补 IPC/查询再做对应页面；每页必须有真实空态 |
| 通知在窗口关闭后失效 | 主进程保留 worker，通知点击可重建窗口；“关窗不退出”已有 |
| 看板被要求拖拽 | 在设计评审中明确：跨列拖拽等于绕过审批，不做 |
| 范围蔓延到 Sentry/Chat/知识库 | 写入非目标；新需求另开一期 |
| 手工建单与示例数据污染真实库 | 示例只种一次并打标；移除有二次确认；手工问题来源独立 |
| 取消请求丢失 | `cancel_requested_at` 持久化，阶段边界检查，重启测试 |
| 派生规则多处实现不一致 | §10.6 作为唯一规则；SQL 与前端共用同一组纯函数测试 |
| 直接复制 multica 代码 | 只读其设计规律；实现全部自写；品牌资产不复用 |

---

## 14. 决策记录

### 用户已决定

- 目标：**成熟产品感优先**（完整对齐 multica 的壳层与视觉）。
- 路线：**对齐 multica 技术栈**（Tailwind v4 + Base UI + shadcn 风格 + lucide + sonner + cmdk + motion）。
- 问题来源：**手工建单 + 可删示例**；本期不接 Sentry。
- 终态重试：**新建任务**，状态机不新增出边。

### Builder review 后的裁定

- 取消请求持久化到 `agent_tasks.cancel_requested_at`，并在阶段边界生效。
- 看板列与计数统一走 §10.6；`CANCELLED` 不单独成列，回退到上一个非取消任务。
- 通知设置通过 `settings.get` RPC 读取，main 不直连 DB；首版不做定时免打扰。
- 收件箱删除“系统”分组，`inbox_items.kind` 仅三种。
- 自测只比较 `baseline`/`test` 的退出码并展示原始输出，不解析失败用例列表。
- 审批页只展示 `plan.files` 拟改文件，不展示真实 Diff。
- 同一 issue 只允许一个活跃任务；`tasks.enqueue` 幂等。
- 手工问题使用内置 `manual` 连接器；新增 `issue_number`/`DEV-n` 标识与 `archived_at`。

### 我方判断（可在评审中推翻）

- rail 只放：收件箱 / 问题 / 代理 / 设置；项目放二级导航；不做 Chat、自动化、知识库入口。
- 看板列 = 流程阶段；不做跨列拖拽。
- 每个问题一个标签页，页内分 `概览 / 修复运行 / 改动`。
- 主按钮用近黑 ink，蓝色只做焦点与链接，代理用琥珀标识。
- 首版浅色默认，dark tokens 同步实现。
- 不做评论、附件、@提及；审批意见只存在于审批动作。
- 通知触发点固定为：待审批、完成、失败。
- 标签与外观偏好存 localStorage；通知开关存 `app_settings`。
- “取消运行”首版只在阶段边界生效，不硬杀 Agent。

### 留给构建者

- 组件 API、文件拆分、Tailwind 类与 tokens 的具体数值。
- SQL 查询与索引细节、IPC 请求/响应 schema 字段命名。
- 图标映射、动效曲线、Diff 高亮实现。
- 测试清单的具体用例与断言。
- 若 P0 发现 Electron-as-Node 跑 vitest 不可行，选择拆分测试命令的具体形式。
- 手工建单弹窗的字段顺序与校验文案。

---

## 15. 实现记录（2026-11-26）

已落地：

- Tailwind v4 + Base UI + lucide + sonner + cmdk + React Query + Markdown + Virtuoso，字体使用 Inter / Geist Mono。
- 自绘标题栏、多标签、图标 rail、二级导航（可拖拽宽度）、⌘K 命令面板、快捷键、标签持久化。
- 问题看板 / 列表、阶段派生、手工建单、编辑、归档、无任务删除、项目绑定。
- 问题详情三栏：概览 / 修复运行 / 改动，右属性栏可折叠。
- 六阶段 stepper、方案审阅、结构化日志、自测退出码对比、Diff 查看、取消与重新修复。
- 收件箱（分组 + 已读）、系统通知、Dock badge、Toast。
- 代理页：运行时、当前运行、最近运行、近 7 天统计。
- 设置：项目注册/编辑/启停/示例移除、通知开关、浅色/深色/跟随系统、关于与诊断复制。
- 数据层：`issues.create/update/archive/delete/get/stats`、`tasks.cancel`、`inbox.*`、`settings.*`、`agent.status`、`demo.remove`；迁移 `0002_ui_refactor.sql`。
- 任务管理器：收件箱端口、取消持久化、耗时/成本、baseline/test 输出、终态重新修复 = 新任务。
- 测试命令改为 Electron-as-Node，恢复全绿：`npm test`。

与设计的差异（有意）：

- 未使用 `motion` 与 `react-resizable-panels`，导航拖拽为轻量原生实现；依赖已移除。
- 看板不做跨列拖拽（设计已明确）。
- 设置未提供定时免打扰（首版非目标）。
- Diff 使用自写行高亮，未引入 shiki。
- 项目路径使用文本输入，未接入系统文件选择器。
