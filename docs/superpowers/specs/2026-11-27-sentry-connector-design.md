# Sentry 数据源接入设计

日期：2026-11-27
状态：已实施（v2：数据源挂在项目上）

## 1. 意图与背景

DevPilot 的问题不再手工新建，而是从 Sentry 等平台拉取后走「Plan → 审批 → 修复 → 自测 → Diff」。第一版把数据源放在「设置 → 数据源」，用 `projectMap` 把 Sentry 项目映射到本地项目；实践下来映射是间接的：同一件事要在设置和项目两处对齐，且映射关系只存在于 JSON 里，数据库没有约束。

第二版改为：**数据源按项目配置**。项目编辑弹窗里填 Sentry 组织、项目、Token，问题自动绑定到该项目，一条配置决定「从哪来、落到哪」。

## 2. 目标

- 每个本地项目可配置一个 Sentry 数据源；同步来的问题固定属于该项目。
- 问题可编辑（标题、描述、严重度、来源链接、堆栈），但项目由来源决定，不可改绑。
- 项目停用即暂停同步，重新启用自动恢复。
- 结构上允许将来为同一项目增加其他平台的数据源（每个平台一条）。

## 3. 非目标

- 不做 Webhook，只轮询。
- 不做问题归档/恢复。
- 不修改状态机。
- 不实现 Sentry 以外的适配器。
- 不做 source map 上传（由目标仓库自行处理）。

## 4. 反目标

- 同步失败不能阻塞任务执行 tick。
- token 不进入日志、worker 事件或 renderer 普通数据流。
- 不在 renderer 做字段合并或业务规则。
- 不因拉取产生重复的本地问题。

## 5. 方案取舍

### 5.1 数据源放哪

| 方案 | 说明 | 结论 |
|---|---|---|
| 全局连接器 + 映射表 | 设置里配一条，再映射到多个项目 | 间接，JSON 无约束，弃用 |
| **按项目配置（选定）** | 每个项目一条连接器，配置里只有一个 `projectSlug` | 配置与归属一致，数据库唯一索引兜底 |
| 全局共享账号 + 项目选 slug | token 只存一份 | 不支持不同组织/团队，弃用 |

### 5.2 问题的项目归属

选定 **锁死**：连接器通过 `project_id` 归属项目，问题写入时自动绑定到该项目的 `source='auto'` 绑定。问题详情/编辑不再提供改绑；worker 对 `issues.update` 与 `issues.bindProject` 中涉及项目的变更返回 `PROJECT_LOCKED`。

### 5.3 同步与编辑冲突

同步只更新不可编辑字段：`occurrence_count`、`last_seen_at`、`source_status`、`raw`、`content_hash`、`updated_at`。`title`、`description_md`、`severity`、`source_url`、`first_seen_at` 保留本地值；`stack_trace` 仅在为空时写入。

## 6. 数据模型

迁移 `0007_project_data_sources.sql`：

```sql
ALTER TABLE connectors ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX ux_connector_project_type
  ON connectors(project_id, type) WHERE project_id IS NOT NULL;
```

连接器配置（`config_enc` 存 UTF-8 JSON 明文）：

```json
{
  "baseUrl": "https://de.sentry.io",
  "orgSlug": "9943d340abd6",
  "projectSlug": "my-react-page",
  "token": "sntryu_…",
  "query": "is:unresolved",
  "statsPeriod": "14d",
  "includeStacktrace": true,
  "maxPages": 2
}
```

- `projects.dataSource.get` 返回的 token 为掩码；编辑时留空表示沿用已保存的 token。
- `type` 目前只接受 `sentry`；`manual` 占位连接器不参与调度、不在 UI 出现。

## 7. 组件改造

### 7.1 packages/connectors

- `SentryHttpClient` 新增 `projectSlug`：有值时用 `/api/0/projects/{org}/{project}/issues/`，缺省时退回组织级端点（仅供测试/兼容）。
- 分页解析 `Link` 头；429 带 `Retry-After`。
- `fetchLatestEvent(issueId)` 补堆栈；`testConnection()` 校验组织并列出项目（最多 3 页）。

### 7.2 packages/db

- `ConnectorRepo`：`getByProject(projectId, type)`、`upsertForProject(...)`；`due()` join `projects`，项目停用则不调度。
- `IssueRepo.ingest` 冲突时只更新第 5.3 节列出的字段；插入时分配 `issue_number` 与 `source_project_slug`；返回 `{ inserted, updated }`。
- `IssueRepo.updateStackTrace()` 只写堆栈（及有值时的 fingerprint）。

### 7.3 apps/worker

- 每 30 秒检查到点连接器（到点 = `next_run_at <= now`），默认间隔 5 分钟；失败按 `nextDelay(attempts)` 退避。
- 同步流程：多页拉取 → 归一化 → ingest → 全部绑定到 `connector.project_id` → 补堆栈 → `setRunResult` → `emit issues_synced`。
- 堆栈补拉集合 = 本轮新插入 ∪ `stack_trace IS NULL` 的旧问题，单轮上限 50、串行 120ms（守住 10 次/秒）。
- 项目停用：`due()` 不返回；正在运行的同步仍会完成。
- 一次性迁移 `migrateConnectorsToProjects()`：把旧「全局连接器 + projectMap」按映射拆成每项目一条连接器，并把对应问题的 `connector_id` 迁移过去；旧行停用。以 `app_settings.connector_split_v1` 标记，只跑一次。

### 7.4 packages/shared

IPC（替代 v1 的 `connectors.*`）：

```ts
projects.dataSource.get      { projectId }
projects.dataSource.update   { projectId, enabled, config, pollMs? }
projects.dataSource.test     { projectId?, config }
projects.dataSource.syncNow  { projectId }
```

`issues.create` 已移除。`WorkerEvent` 增加 `issues_synced`。

### 7.5 apps/desktop

- 设置里不再有「数据源」入口。
- 项目编辑弹窗新增「数据源 · Sentry」：启用开关、区域地址、组织 slug、Token、项目 slug（测试连接后变为下拉）、查询、时间范围、页数、间隔、堆栈开关；展示最近错误/警告与最近同步时间。
- 项目卡片显示 `Sentry 已启用 / 已停用 / 同步失败` 与最近同步时间。
- 问题编辑弹窗的项目字段改为只读；「开始修复」在未绑定时禁用。
- 删除问题确认文案说明：同步来源的问题会在下一轮同步后重新出现（已接受的语义）。

### 7.6 堆栈存储与 Agent 输入

- `stack_trace` 存结构化 JSON：`{ exceptions, tags, breadcrumbs, request }`。链式异常全部保留，**根因排在最前**（Sentry 原始顺序是「包装异常 → 根因」，入库时反转）。
- frame 保留 `filename / function / lineNo / colNo / inApp`；旧扁平数组会在下一轮同步被重新补拉（`substr(stack_trace,1,1) = '['` 视为待升级）。
- 描述保持简洁（Culprit + Message），不塞堆栈。
- `IssueView` 增加 `stackTrace`；`planPrompt` 通过 `formatStackForPrompt()` 把结构化堆栈压成紧凑文本注入，Agent 因此能看到根因帧、environment/url/release、breadcrumbs。
- 源码行（`context_line`）不在事件 API 里，暂不展示；Sentry 页面上的代码块是前端另行解析 artifact bundle 得到的。

### 7.7 旧数据接管

保存数据源时（`projects.dataSource.update`）执行 `adoptLegacyIssues()`：把 `project_id IS NULL` 的旧连接器下、`source_project_slug` 与当前配置相同的 issue 迁到新连接器并绑定项目；若新连接器已有同一 `external_id`，删除旧的孤儿行。这样重新配置数据源不会产生重复问题。

## 8. 安全

- token 存本地 SQLite 明文（与 `llm.api_key` 先例一致），只在 worker 内使用。
- renderer 只拿到掩码 token。
- `projects.dataSource.test` 只读，不写库。

## 9. 错误处理

| 情况 | 行为 |
|---|---|
| 配置不完整 | `INVALID_CONFIG` / `PROJECT_SLUG_REQUIRED`，退避 |
| 401 / 403 | `last_error='Sentry 401…'`，退避 |
| 429 | 读 `Retry-After`，退避 |
| 单个事件补拉失败 | 忽略该条，下一轮再试 |
| 项目停用 | 不调度；重新启用后自动恢复 |

## 10. 测试

- `sentry-http`：项目级 URL、组织级回退、Link 分页、429、404 latest event、项目列表。
- `connectors` 仓储：按项目唯一、`due()` 跳过停用项目、有问题的连接器不可删除、运行结果落库。
- `issue-ingest`：本地编辑字段不被覆盖、`issue_number` 分配、堆栈只写一次、`updateStackTrace` 不动计数/raw、旧扁平堆栈会被重新补拉。
- `sentry-stack`：链式异常根因在前、tags/breadcrumbs/request 提取、`framesFromEvent` 取根因帧。
- `issue-stack`（core）：`formatStackForPrompt` 的紧凑渲染与旧数组兼容。
- 端到端（真实 Sentry）：配置数据源 → 测试连接 → 同步 → 问题绑定到项目 → 改绑被拒（`PROJECT_LOCKED`）；旧格式拆分迁移后问题数量不变且全部绑定。

## 11. 留给实施者

- 远程项目列表的展示细节（当前为下拉）。
- 同步状态刷新频率（当前由 `issues_synced` 事件驱动）。
- 将来接入第二个平台时，`connectors(type, project_id)` 的唯一索引已经就绪。
