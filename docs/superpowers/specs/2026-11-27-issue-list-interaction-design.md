# 问题列表：行内删除 + 可读性调整（短设计）

日期：2026-11-27

## 意图

问题列表目前 7 列挤在单行里，行高约 34px、标题 13px，信息密度过高、不易扫读；删除入口只在详情页「⋯」里，列表无法直接删除。目标：让列表本身可扫读、可直接操作。

## 目标 / 非目标

- 目标：把列表行从「数据表」改成两层信息结构；hover 浮出「⋯」菜单，提供「编辑问题 / 删除问题」。
- 非目标：不改状态机、不改删除规则（有运行记录的问题仍不可删）、不引入归档/恢复、不改 worker/IPC（`issues.delete` 已存在）。

## 硬约束

- `issues.delete` 仅在 `agent_tasks` 无记录时成功；UI 不得绕过。
- 列表数据来自 `issues.list` 的 `IssueSummary`，不新增 IPC。
- 样式只用 Tailwind token，不新增 CSS 文件。

## 备选方案

1. **精简表格 + 双行（已选）**：列头保留「状态 / 标题 / 严重度 / 最近出现」；标识、项目、出现次数收进标题下方第二行；行高约 56–60px。保留列头排序，改动集中在 `issue-list.tsx`。
2. **两行条目、无列头（未选）**：Linear 风格，更透气，但排序要收进工具栏下拉，列表更松散、与现有表格交互不一致。

## 设计

### 行结构

```
状态        标题                                        严重度   最近出现
● 修复中    TypeError: Cannot read properties of…        高      3 分钟前   ⋯
            DEV-128 · 支付服务 · 出现 12 次
```

- 行：`py-3`（约 58px 高），`border-b line-soft`，`hover:bg-surface-hover`，hover/键盘聚焦时整行可点进详情。
- 标题：`text-body`（14px）`text-ink`，单行截断；第二行 `text-caption text-ink-3`：`标识 · 项目 · 出现 N 次`（项目未绑定显示 warning 文案）。
- 状态列：图标 + 文案，保持现状；严重度列：图标 + 文案（不再只有图标色点）。
- 严重度与最近出现列头保留排序按钮，逻辑不变。
- 末尾新增 40px 固定操作列（列头留空），避免 hover 出现时布局抖动。

### 行内操作

- 操作列内是 `IconButton`「更多操作」+ 现有 `Menu`：`编辑问题`、分隔线、`删除问题`。
- 点击「⋯」不触发行跳转（`stopPropagation`）。
- `latestTaskId === null` 时删除可用；否则显示为禁用项，右侧提示「有运行记录」。
- 删除：复用 `Dialog` 二次确认 → `call("issues.delete", { issueId })` → 失效 `issues`/`stats` → toast；成功后关闭确认框。
- 编辑：复用 `IssueEditDialog`；其 props 从 `IssueDetail` 放宽为 `IssueSummary`（该组件只读 summary 字段），列表可直接打开。

### 状态

- 加载骨架高度同步为 56px，避免切换时跳动。
- 空状态不变。

## 留给实现者

- 行内键盘可达性（`tabIndex`/Enter）是否顺手补上。
- 删除成功后是否需要滚动位置保持（预期无需特殊处理）。
