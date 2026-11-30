# DevPilot 界面审查修复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按 `docs/ui-audit-2026-11-30.html` 修复 40 项界面问题，统一设计系统并补上运行带与 diff 两个核心时刻。

**Architecture:** 先改 token 与基础组件（颜色、圆角、图标、状态徽章、diff 解析），再改壳层与各页面。行为变化仅三处：问题可改绑项目、项目/复盘编辑有未保存状态、diff 显示真实行号。其余均为结构与样式调整。

**Tech Stack:** Electron 33、React 18、TypeScript strict、Tailwind v4 + CSS tokens、@base-ui/react、lucide-react、vitest（必须跑在 Electron 的 Node 中）。

**Spec:** `docs/ui-audit-2026-11-30.html`

## Global Constraints

- 测试命令只能是 `npm test` / `npm test -- <path>`（内部用 `ELECTRON_RUN_AS_NODE=1 electron`），不要用 `npx vitest`。
- 不改状态机、不改 IPC 契约、不在 renderer 写业务规则；项目改绑复用既有 `issues.update` 的 `projectId`。
- 不新增零散 CSS 文件；只用 Tailwind 与 `styles/tokens.css`。
- 圆角三层：控件/菜单 8、卡片 12、对话框 16；图标只用 lucide 的 14/16/18，线宽一致。
- 全站无渐变、无发光、无 emoji、无全大写宽字距标签、无循环装饰动画。
- 12px 及以下文字在浅色与深色下对比度均 ≥ 4.5:1。
- 每屏只有一个主按钮；动作跟着对象走。
- 用户未要求提交，因此不执行 git commit。
- 基线：`npm test` 330 passed / 1 skipped；`npm run typecheck` 通过。每个任务结束时不得低于该基线。

## Review Focus

- 项目保存的 dirty 判定：`ProjectPanel` 初始快照必须包含所有表单字段，程序化修改（测试里的 `fireEvent.change`）也要置脏；否则会禁用保存并破坏现有测试。
- diff 解析：`@@ -a,b +c,d @@`、纯上下文行、`\ No newline at end of file`、空 hunk 都不能让行号错位。
- 步骤条隐藏“问题”后：`QUEUED/PREPARING` 与 `FETCH_ISSUE` 失败时不能把“方案”误标为失败；状态事件到步骤的映射保持不变。
- 命令面板：空查询仍显示动作与全部项目；非空查询必须按名称/路径过滤，且复盘结果也参与过滤。
- 问题改绑项目：改绑后 Agent 权限与 worktree 来自新项目，保存后必须刷新 issue/task 查询，避免显示旧项目。

---

### Task 1: Token 与基础组件

**Files:**
- Modify: `apps/desktop/src/renderer/styles/tokens.css`
- Modify: `apps/desktop/src/renderer/components/ui/card.tsx`
- Modify: `apps/desktop/src/renderer/components/ui/section-card.tsx`
- Modify: `apps/desktop/src/renderer/components/ui/dialog.tsx`
- Modify: `apps/desktop/src/renderer/components/ui/severity-icon.tsx`
- Modify: `apps/desktop/src/renderer/components/ui/status-icon.tsx`
- Modify: `apps/desktop/src/renderer/components/ui/agent-mark.tsx`
- Modify: `apps/desktop/src/renderer/components/shell/brand.tsx`
- Delete: `apps/desktop/src/renderer/components/ui/badge.tsx`

**Interfaces:**
- Produces tokens: `--warning-ink`, `--success-ink`, `--danger-ink`, `--radius-dialog`, `--text-display`; Tailwind colors `warning-ink`, `success-ink`, `danger-ink`.
- Produces `SeverityIcon` unchanged signature; ties only `critical` to `text-danger`, others `text-ink-2`.

- [ ] **Step 1: 更新 tokens。** 浅色 `--text-3: oklch(0.54 0.012 286)`；新增三枚 ink；`--card-radius: 12px; --control-radius: 8px; --dialog-radius: 16px`；`--text-display: 24px; --text-display--line-height: 32px`；`@theme inline` 映射三枚 ink 与 `--radius-dialog`；删除 `--violet`、`--color-violet`、`--text-body-lg` 及其 line-height。深色新增 ink：warning 0.82/0.13/75、success 0.80/0.12/155、danger 0.78/0.16/25。
- [ ] **Step 2: 统一圆角。** `SectionCard` 改 `rounded-card`；`Dialog` 改 `rounded-dialog`；Card 保持 `rounded-card`；菜单/下拉保持 8。
- [ ] **Step 3: 简化严重度。** `TONE` 改为 `critical: "text-danger"`，其余 `"text-ink-2"`；保留柱数。
- [ ] **Step 4: 图标线宽。** StatusIcon 所有 strokeWidth 改 1.5；AgentMark 的 Zap strokeWidth 1.5、默认 size 16；BrandMark strokeWidth 1.5。
- [ ] **Step 5: 删除死组件。** 确认无 `import.*Badge` 后删除 `badge.tsx`。
- [ ] **Step 6: 验证。** `npm run typecheck && npm test -- apps/desktop/src/renderer`（预期现有 renderer 测试全绿）。

### Task 2: 壳层与页头

**Files:**
- Modify: `apps/desktop/src/renderer/app/App.tsx`
- Modify: `apps/desktop/src/renderer/components/shell/title-bar.tsx`
- Modify: `apps/desktop/src/renderer/components/shell/rail.tsx`
- Modify: `apps/desktop/src/renderer/components/shell/nav-panel.tsx`
- Modify: `apps/desktop/src/renderer/features/issues/issues-view.tsx`
- Modify: `apps/desktop/src/renderer/features/postmortems/postmortems-view.tsx`
- Modify: `apps/desktop/src/renderer/features/settings/settings-view.tsx`
- Modify: `apps/desktop/src/renderer/features/projects/projects-view.tsx`

**Interfaces:**
- Page header contract: `h-13 px-6`, `<h1 class="text-title font-medium text-ink">` (18/28).
- TitleBar no longer renders `routeTitle`; back/forward and search remain.

- [ ] **Step 1: 去掉内层窗口。** App.tsx 的 `main` 内直接渲染 `RouteView`，内容容器改为 `flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas`，删除 `rounded-lg border shadow-[...]` 与 `p-1.5` 外包。
- [ ] **Step 2: 标题只出现一次。** TitleBar 删除 routeTitle 的 `<span>` 与其 import；保留拖拽区、前进后退、搜索。删除 `routeTitle` 导出？保留给其他调用（无则删）。
- [ ] **Step 3: 导航收口。** NavPanel 删除 h2“设置”与 SectionLabel“设置”，只保留 5 行；行高 `h-8`；SettingsView 页头只显示当前分区名（`active.label`），删除“设置 /”面包屑。
- [ ] **Step 4: 页头统一。** 问题、复盘、设置页头 `h-12` → `h-13 px-6`，标题 `text-title font-medium`；项目页 `h-14` → `h-13`，标题保持 `text-title font-medium`。
- [ ] **Step 5: 导航态。** Rail 激活态去掉 `ring-1 ring-accent/20`；计数徽章去掉 `ring-2 ring-surface`，改用 `ring-0` 或直接无 ring；标签 12px。
- [ ] **Step 6: 验证。** `npm run typecheck`；`npm test -- apps/desktop/src/renderer/app/navigation.test.ts`；手动确认四个模块页头一致。

### Task 3: 问题列表

**Files:**
- Modify: `apps/desktop/src/renderer/features/issues/issues-view.tsx`
- Modify: `apps/desktop/src/renderer/features/issues/issue-list.tsx`

**Interfaces:**
- Produces list toolbar: 页头 = 标题 + 搜索 + 同步图标；tab 行右侧 = 项目筛选 + 严重度筛选。
- Produces row action visibility: `opacity-0 group-hover:opacity-100 group-focus-within:opacity-100`.

- [ ] **Step 1: 工具栏重排。** 页头只留标题、搜索（宽 240）、同步按钮（`IconButton` + Tooltip，文案“同步数据源”）；两个 Dropdown 移到 tab 行 `ml-auto`。
- [ ] **Step 2: 计数统一。** 删除标题旁计数药丸；tab 计数保留 stats；空状态文案改为“问题由数据源自动同步；在「项目 → 数据源 · Sentry」中配置。”，`description` 后附一个“打开项目”次级按钮。
- [ ] **Step 3: 行操作隐藏。** 操作单元格外层加 `opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100`。
- [ ] **Step 4: 表格三态。** 行 `py-3` → `py-2.5`；焦点态改为 `focus-visible:bg-surface-hover focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent`。
- [ ] **Step 5: 验证。** `npm test -- apps/desktop/src/renderer/features/issues/issue-list.test.tsx`，修正因计数/文案变化产生的断言；`npm run typecheck`。

### Task 4: 问题详情头部、属性栏与改绑

**Files:**
- Modify: `apps/desktop/src/renderer/features/issues/issue-detail-view.tsx`
- Modify: `apps/desktop/src/renderer/features/issues/properties-panel.tsx`
- Modify: `apps/desktop/src/renderer/features/issues/issue-edit-dialog.tsx`

**Interfaces:**
- Header: 状态行 + 标题（`text-display`）+ `编号 · 项目 · 最近出现`；动作 = 无任务时“开始修复”primary、运行中“取消运行”secondary、待审批仅溢出菜单；批准从头部移除。
- `IssueEditDialog` 提交 `projects.update` 时携带 `projectId`；`issues.update` 已支持该字段。

- [ ] **Step 1: 头部减负。** 删除严重度/来源/创建时间/触发/执行/成本行；保留状态图标+label、项目、编号、`lastSeenAt` 相对时间；标题用 `text-display font-medium tracking-[-0.01em]`。
- [ ] **Step 2: 动作归位。** 删除头部“重新修复”和“批准并执行”；保留“取消运行”与溢出菜单；无任务时保留“开始修复”。待审批时头部仅保留溢出菜单与取消（如运行中）。
- [ ] **Step 3: 属性栏动作。** `properties-panel.tsx` 把“在 Finder 打开”整宽按钮改为卡片标题行右侧 `IconButton`（FolderOpen + Tooltip），路径行保持可复制。
- [ ] **Step 4: 项目改绑。** `issue-edit-dialog.tsx` 的项目字段改为 `Dropdown`，选项来自 `useProjects()`，含“未绑定”；hint 改为“未绑定项目时可选择；已绑定问题会随来源同步更新。”；只读框 h-9 删除。`submit` 的 `issues.update` 携带 `projectId: selectedProjectId || null`。
- [ ] **Step 5: 验证。** `npm run typecheck`；`npm test -- apps/desktop/src/renderer/features/issues`；确认改绑后 `issue`/`issues`/`tasks` 查询刷新（已有 invalidate）。

### Task 5: 步骤条与运行带

**Files:**
- Modify: `apps/desktop/src/renderer/features/runs/run-steps.tsx`
- Modify: `apps/desktop/src/renderer/features/runs/stepper.tsx`
- Modify: `apps/desktop/src/renderer/features/issues/issue-overview.tsx`

**Interfaces:**
- `Stepper` renders `FLOW_STEPS.slice(1)` mapped to internal indices 1–4; `current` internal index remains from `step-model`.
- `IssueOverview` gains optional `bare?: boolean`; when true no `Card` wrapper.
- Run card header shows task id + status label + duration/cost; preparing banner above stepper.

- [ ] **Step 1: 背景上移。** `RunSteps` 在运行卡上方渲染 `<details>`“问题背景”，内容为 `<IssueOverview issue bare />`；`IssueStep` 保留但不再由步骤渲染。
- [ ] **Step 2: 步骤条只显示 1–4。** 在 Stepper 中 `const steps = FLOW_STEPS.slice(1)`，内部 `stepIndex = i + 1`；`current` 为 0 时不标记任何节点。连接线使用内部索引比较。
- [ ] **Step 3: 去噪。** 当前节点 `nodeTone` 去掉 `ring-4 ring-accent/10`；删除每个节点的透明选中条；选中态只用节点下 2px accent 线。步骤勾 `strokeWidth` 改 1.5。
- [ ] **Step 4: 运行数据上卡。** RunSteps header 增加 `taskStatus` 标签、`duration(executedMs)`、`money/estimatedCost`；复用 IssueDetail 的成本计算，抽到 `features/runs/run-summary.ts`（`runElapsedMs(events, task)`, `runCost(events, task, agentStatus)`）。
- [ ] **Step 5: 显示步骤选择。** `step = pinned ?? Math.max(1, currentStepIndex(task, events))`；`QUEUED/PREPARING` 时在步骤区上方显示 preparing 文案；`FAILED` 且 `failedStepIndex===0` 时 `FailureNotice` 照常显示，节点不误标。
- [ ] **Step 6: 验证。** `npm test -- apps/desktop/src/renderer/features/runs/step-model.test.ts`；新增/更新 stepper 渲染断言（无“问题”节点、无 `ring-4`）；`npm run typecheck`。

### Task 6: 方案卡与自测卡

**Files:**
- Modify: `apps/desktop/src/renderer/features/runs/plan-review.tsx`
- Modify: `apps/desktop/src/renderer/features/runs/verify-card.tsx`
- Modify: `apps/desktop/src/renderer/features/runs/run-steps.tsx`

**Interfaces:**
- `PlanDetails` 只保留卡头折叠；底部操作条 `批准并执行`（primary）在 `onApprove` 存在时渲染。
- `VerifyCard` 新增判定函数 `verifyOutcome(baseline, verify): "verified" | "regressed" | "no-regression" | "not-run"`，导出供测试。

- [ ] **Step 1: 方案卡收口。** 删除“查看完整方案”按钮；摘要下改为操作条：右侧 primary“批准并执行”；`approveDisabled` 保留。Badge 改用 `text-warning-ink / text-success-ink / text-danger-ink`。
- [ ] **Step 2: 自测判定。** 实现四态文案：根因已验证 / 仍有失败 / 无回归 / 未运行；列标题改为“修改前（基线）/ 修改后（测试）”；命令名用 mono 小字；语义文字用 ink token。
- [ ] **Step 3: 测试。** 新建 `verify-card.test.ts`（node 环境即可，纯函数）覆盖四态；`npm test -- apps/desktop/src/renderer/features/runs/verify-card.test.ts`。
- [ ] **Step 4: 验证。** `npm test -- apps/desktop/src/renderer/features/runs/plan-review.test.tsx`，修正重复按钮断言；`npm run typecheck`。

### Task 7: diff 真实行号与产物化

**Files:**
- Create: `apps/desktop/src/renderer/features/runs/diff-model.ts`
- Create: `apps/desktop/src/renderer/features/runs/diff-model.test.ts`
- Modify: `apps/desktop/src/renderer/features/runs/diff-view.tsx`

**Interfaces:**
- `parseDiff(diff: string): DiffFile[]`，`DiffFile = { path, status: "A"|"M"|"D", additions, deletions, lines: DiffLine[] }`，`DiffLine = { kind: "add"|"del"|"ctx"|"hunk", text, oldNo: number|null, newNo: number|null }`。

- [ ] **Step 1: 写失败测试。** 覆盖 `@@ -12,3 +12,4 @@` 的旧/新行号、新增行只有新号、删除行只有旧号、上下文行两者都有、`\ No newline` 跳过。
- [ ] **Step 2: 实现解析器。** 在 `diff-model.ts` 中按 hunk 头维护 `oldLine/newLine`；`+` 增新号、`-` 增旧号、空格上下文两者递增；`\` 行忽略。
- [ ] **Step 3: 改渲染。** `DiffView` 用双行号槽（old 40 / new 40，等宽右对齐）；增删行加 2px 左线；hunk 头 `bg-surface-selected text-ink-3`；summary 加 `sticky top-0 z-10 bg-surface`。
- [ ] **Step 4: 验证。** `npm test -- apps/desktop/src/renderer/features/runs/diff-model.test.ts`；`npm run typecheck`。

### Task 8: 日志可读性

**Files:**
- Modify: `apps/desktop/src/renderer/features/runs/log-stream.tsx`
- Modify: `apps/desktop/src/renderer/features/runs/run-steps.tsx`

**Interfaces:**
- Event rows: 44px 左时间槽；assistant 13/20；tool 12/18。

- [ ] **Step 1: 左时间槽。** 每个 EventRow 外层 `flex`，首列 `<span class="w-11 shrink-0 pt-0.5 font-mono text-micro text-ink-faint tabular">{time}</span>`；删除各行右对齐时间。
- [ ] **Step 2: 字号。** assistant_text 用 `text-label leading-5`（13/18?）——目标 13/20 用 `text-[13px] leading-5`；tool_use/tool_result 用 `text-caption leading-[18px]`。
- [ ] **Step 3: 全屏日志。** 标题栏背景 `bg-canvas`，保留 40px 与 76px 左侧让位；标题加任务编号（若可得）。
- [ ] **Step 4: 验证。** `npm test -- apps/desktop/src/renderer/features/runs/prompt-logs.test.tsx`；`npm run typecheck`。

### Task 9: 复盘状态与头部

**Files:**
- Create: `apps/desktop/src/renderer/features/postmortems/knowledge-status.tsx`
- Modify: `apps/desktop/src/renderer/features/postmortems/postmortems-view.tsx`
- Modify: `apps/desktop/src/renderer/features/postmortems/postmortem-detail-view.tsx`
- Modify: `apps/desktop/src/renderer/features/runs/postmortem-card.tsx`

**Interfaces:**
- `KnowledgeStatusBadge({ status, variant = "badge" })`，variant `"dot" | "badge"`；label 与 tone 集中定义。

- [ ] **Step 1: 抽组件。** 新建组件，集中 `STATUS_LABEL` 与 tone；badge 用 ink token 描边/文字；dot 用 `size-2` 圆点 + caption。
- [ ] **Step 2: 三处替换。** 列表 `variant="dot"`；详情与运行卡 `variant="badge"`；删除两处重复 `STATUS_CLASS`。
- [ ] **Step 3: 复盘页头。** 删除“整理项目记忆”按钮，改为项目筛选旁的 `Menu`（MoreHorizontal）中的菜单项，未选项目时 disabled；主按钮只留新增复盘。
- [ ] **Step 4: 详情动作。** 头部保留状态动作 + 编辑 + `Menu`（删除）；删除红色常驻按钮。
- [ ] **Step 5: 编辑粘性栏。** 编辑态容器底部加 `sticky bottom-0` 保存/取消栏，显示“未保存”；⌘S 监听保存。
- [ ] **Step 6: 验证。** `npm test -- apps/desktop/src/renderer/features/postmortems`；更新因按钮位置变化的断言；`npm run typecheck`。

### Task 10: 项目页

**Files:**
- Modify: `apps/desktop/src/renderer/features/projects/projects-view.tsx`
- Modify: `apps/desktop/src/renderer/features/runs/merge-dialog.tsx`
- Modify: `apps/desktop/src/renderer/features/projects/projects-view.test.tsx`

**Interfaces:**
- `ProjectPanel` 新增 `onDirtyChange?: (dirty: boolean) => void`.
- 四个分区：仓库与命令 / Agent 权限 / 自动修复与复盘 / Sentry 数据源。
- 保存栏：`dirty` 时启用；`creating` 时按必填判断；切换项目前确认。

- [ ] **Step 1: 宽度与分区。** 外层 `max-w-[840px]`；删除内层 `max-w-[880px]`；合并仓库+命令，合并自动修复+复盘；Section 标题 13px medium。
- [ ] **Step 2: dirty 状态。** 用 `useRef<string>` 存初始快照（所有可编辑字段 JSON），每次渲染计算当前快照；`dirty = !creating && current !== initial`；`onDirtyChange` 通知父级；保存按钮 `disabled={!dirty || saving}`；底栏显示“未保存”并去掉 `backdrop-blur`。
- [ ] **Step 3: 切换确认。** ProjectsView 用 `dirtyRef`；`setSelectedId`/`setCreating` 前若 dirty 且目标不同，`window.confirm("有未保存的修改，切换后不会保留。")`。
- [ ] **Step 4: 控件统一。** 最低置信度/严重度改用 `Dropdown`；合并弹窗目标分支改 `Dropdown`，checkbox 改 `Switch`。
- [ ] **Step 5: 数据源操作条。** 测试连接/同步移到字段组下方右对齐操作条；标题“Sentry 数据源”。
- [ ] **Step 6: 测试。** 更新 `projects-view.test.tsx`：保存前先修改预算（已做），断言 dirty 后按钮可用；新增“未修改时保存禁用”“修改后出现未保存”。`npm test -- apps/desktop/src/renderer/features/projects/projects-view.test.tsx`。

### Task 11: 设置与统计

**Files:**
- Modify: `apps/desktop/src/renderer/features/settings/settings-view.tsx`
- Modify: `apps/desktop/src/renderer/app/App.tsx`

**Interfaces:**
- Stats 布局：成功率为主数字（`text-display`），其余四项为一行安静指标（label 12 / value 15，无图标）。
- Toaster `richColors={false}`。

- [ ] **Step 1: 统计重排。** 删除 `StatCard` 图标与五等宽卡；主数字成功率；其余四项 `grid grid-cols-2 sm:grid-cols-4` 的文字指标；数字 tabular。
- [ ] **Step 2: 文案。** 主题说明改“默认浅色；可跟随系统或固定深色。”；删除“注意：”；“修复完成”通知说明精简。
- [ ] **Step 3: toast。** `<Toaster richColors={false} ...>`，保留 closeButton 与位置。
- [ ] **Step 4: 验证。** `npm run typecheck`；手动确认五节设置均正常。

### Task 12: 命令面板

**Files:**
- Create: `apps/desktop/src/renderer/lib/command-search.ts`
- Create: `apps/desktop/src/renderer/lib/command-search.test.ts`
- Modify: `apps/desktop/src/renderer/components/command/command-palette.tsx`

**Interfaces:**
- `matchesQuery(text: string, query: string): boolean` 与 `filterByQuery<T>(items, query, getText): T[]`。
- Palette adds `usePostmortems(null, null)` and a “复盘” group capped 5.

- [ ] **Step 1: 测试。** `matchesQuery("demo", "") === true`；大小写、路径、空查询、无匹配。
- [ ] **Step 2: 实现并接入。** 项目按 `name + path` 过滤；复盘按 `title + summary` 过滤；非空查询隐藏“动作”组；结果各截断 5/8。
- [ ] **Step 3: 验证。** `npm test -- apps/desktop/src/renderer/lib/command-search.test.ts`；`npm run typecheck`。

### Task 13: 全局收尾与回归

**Files:**
- Modify: 所有仍使用 `font-semibold` 的 renderer `.tsx`（改为 `font-medium`）
- Modify: `rail.tsx`、`postmortems-view.tsx`、`postmortem-card.tsx` 等中文 `text-micro` 标签（改 `text-caption`）
- Modify: 表格/项目行焦点态
- Test: `npm test`、`npm run typecheck`

- [ ] **Step 1: 字重收口。** `grep -rn "font-semibold" --include='*.tsx'` 后逐处改为 `font-medium`（页面标题、卡片头、对话框标题、Markdown 标题）。
- [ ] **Step 2: 中文小字。** 将中文标签（非数字/mono）的 `text-micro` 提升为 `text-caption`；保留 11px 给编号、计数、keycap。
- [ ] **Step 3: 焦点态。** 所有 `outline-none` 的可点击行（issue/project/postmortem）补 `focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent`。
- [ ] **Step 4: 全量验证。** `npm run typecheck`；`npm test` 预期 ≥330 passed / 1 skipped；检查无 `animate-pulse` 之外的循环动画、无 gradient/emoji。
- [ ] **Step 5: 视觉冒烟。** `npm run dev`，逐页检查：问题列表、详情五步、项目、复盘、设置、命令面板、四个弹窗；确认对比度与页头一致。
