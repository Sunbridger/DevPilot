# 项目级自动修复与可配置审批

- 日期：2026-11-28
- 状态：待批准
- 范围：项目配置、Sentry release 基线解析、自动入队调度、自动审批、renderer 项目页与问题列表标记

---

## 1. 意图

DevPilot 目前每修一个问题都要人点「开始修复」、再点「批准方案」。Sentry 里的问题持续涌入，人工点击成了唯一瓶颈。

本次让项目可以自行决定：**新问题自动进入修复流程；方案是否仍需人工批准由项目配置决定。** 同时明确一条硬规则：**基线只能来自 Sentry release 的 commit，读不到就不修**，不在错误的代码上产出补丁。

不做自动合并、不做 PR、不猜分支。

---

## 2. 目标与非目标

### 目标

1. 项目新增「自动修复」开关；开启后新问题无需人工点击即可进入修复流程。
2. 项目新增「执行前需要人工审批」开关，默认开启；关闭时方案自动批准，任务直接跑到完成。
3. 自动任务的基线固定为 Sentry release 解析出的 commit；解析不出则**不创建任务**，问题标记为「未自动修复」。
4. 自动修复有硬上限：每项目队列深度、每日成本预算、严重度阈值；避免一次同步上百条问题把机器和钱烧掉。
5. 界面能看出每个问题为什么没被自动修复、自动修复花了多少钱、队列里还有多少。

### 非目标

- 不做自动 merge / push / PR / rebase。
- 不根据 environment、标签或分支命名猜基线；没有 release commit 就是停止。
- 不改任务状态机、不改「重新修复 = 新建任务」的语义。
- 不引入多 worker 并行执行（当前 worker 仍是全局串行）。
- 不改非 worktree 模式的行为，也不允许自动修复运行在非 worktree 模式。

### 反目标

- 静默回退到 `default_branch` 继续修 —— 会在错误代码上产出看似成功的补丁，比不修更糟。
- 自动修复绕过审批记录 —— 即使自动批准，也必须留下 approval 行与 decision 来源。
- 自动重试失败的任务 —— 同一问题自动修复失败后不自动再试，避免成本失控。

---

## 3. 现状与约束（已核对代码）

- 项目配置只有 `allow_bash / allow_network / use_worktree`（worktree 默认关）；`projects.base_ref` 存在但未使用。
- 问题由 `packages/connectors` 同步入库，`issues.ingest` 后没有任何自动入队钩子；`tasks.enqueue` 只能人工触发。
- worker（`apps/worker/src/bootstrap.ts:402`）每 2 秒取最多 2 个非终态任务，`busy` 锁下**串行执行整个步骤**（Execute 一步最长 30 分钟）。因此当前没有执行级并发，只有排队。
- `ux_active_task_per_issue` 保证同一问题只有一个活跃任务。
- 审批闸口：`PLANNING → PLAN_REVIEW →(人工 approve)→ EXECUTING`；状态机无直连边。`decideApproval` 已具备幂等与租约保护。
- 非 worktree 模式 Agent 直接改项目工作区。
- 同步时若 `includeStacktrace` 开启，会拉 latest event 补堆栈；event 中含 `release` / `environment` / tags，但 release 只进了 prompt，没有落库成字段。

这些事实决定了下面的关键取舍。

---

## 4. 方案对比

### A. 同步入库时直接 enqueue

连接器 ingest 成功后立刻建任务。实现最短，但：latest event 与 release 尚未补齐，只能拿列表接口的残缺信息；一次同步 100 条会瞬间堆积；进程重启后无法恢复未入队的问题。

### B. worker tick 内做一次 sweep（选中）

每轮 tick 扫描满足条件的项目与问题，逐个解析基线、建任务。优点：天然限流、重启可恢复、能用上同步后的完整数据、规则集中在一处可测试。缺点：从问题入库到入队最多延迟 2 秒（可接受）。

### C. 独立调度表 + 调度进程

为自动修复单独建队列表与调度循环。当前规模下是重复的排队系统，worker 的 `agent_tasks` 本身已经是队列。

**选择 B。** A 无法限流且时序脆弱；C 过度设计。B 把「谁该被自动修复」变成一个可单测的纯查询 + 解析函数。

---

## 5. 详细设计

### 5.1 数据模型（新增迁移 `0009_project_autofix.sql`）

```sql
ALTER TABLE projects ADD COLUMN auto_fix INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN auto_fix_require_approval INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN auto_fix_min_confidence TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE projects ADD COLUMN auto_fix_min_severity TEXT NOT NULL DEFAULT 'high';
ALTER TABLE projects ADD COLUMN auto_fix_max_queued INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN auto_fix_daily_budget_cny REAL NOT NULL DEFAULT 20;
ALTER TABLE projects ADD COLUMN auto_fix_enabled_at INTEGER; -- 自动修复最近一次被开启的时间

ALTER TABLE issues ADD COLUMN release_version TEXT;
ALTER TABLE issues ADD COLUMN release_commit TEXT;
ALTER TABLE issues ADD COLUMN autofix_blocked TEXT;
ALTER TABLE issues ADD COLUMN autofix_blocked_at INTEGER;

ALTER TABLE agent_tasks ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual'; -- 'manual' | 'auto'
ALTER TABLE agent_tasks ADD COLUMN base_commit TEXT;

ALTER TABLE approvals ADD COLUMN decided_by TEXT; -- 'human' | 'auto'
```

- `auto_fix=1` 时 `use_worktree` 强制为 1，在 `projects.update` / `projects.register` handler 里写入，不依赖 UI。
- 不改 `projects.base_ref`（仍是未使用字段，不参与本设计）。

### 5.2 Sentry release → commit（唯一基线来源）

**版本号从哪来**

Sentry 的 issue 列表接口**不保证**返回 `firstRelease` / `lastRelease`（已核对官方文档示例）。可靠来源是 latest event 的 `release` 字段：

1. 若执行了「拉取堆栈」，latest event 已拿到，`event.release` 顺手写入 `issues.release_version`。
2. 未被拉取过的候选问题，由 sweep 调一次 `GET /issues/{id}/events/latest/`，只取 `event.release`（同时可复用补堆栈）。
3. 若列表 payload 恰有 `raw.lastRelease.version`，免费采用，不发额外请求。

每个候选问题最多一次 event 请求，且只针对通过其他条件的候选；不做全量回填。

**version → commit**

`GET /organizations/{orgSlug}/releases/{version}/`：

- 取 `lastCommit.id`（提交 SHA）。
- 若为空，尝试 `versionInfo.buildHash`，仅当匹配 `^[0-9a-f]{7,40}$` 时采用。
- 官方 release 详情**没有**顶层 `commits[]` 数组，不设计该回退。

**commit 落地**

`git rev-parse --verify <sha>^{commit}` → 失败则 `git fetch origin <sha>` 一次 → 仍失败 → `autofix_blocked='commit_missing'`。

**基线语义**：worktree 从该 commit 建 `devpilot/<taskId8>`，**不是**分支 tip。agent 修的是报错版本对应的代码。若 `default_branch` 已前进，补丁应用时可能冲突，这由用户在应用补丁时处理，DevPilot 不 rebase。

**失败与缓存（按版本，进程内）**

| 情况 | 处理 | 清除条件 |
|---|---|---|
| `release_version` 为空，或 404（该 release 未上传） | `autofix_blocked='release_missing'` | `release_version` 变化时 |
| 401 / 403 | 缓存 30 分钟后重试；写 `release_forbidden` | 数据源配置更新、自动修复重新开启、或 30 分钟后重试成功 |
| 网络 / 5xx | 缓存 10 分钟后重试，不写 blocked | — |
| `lastCommit.id` 为空 | `commit_missing` | `release_version` 变化时 |
| 本地无 commit 且 fetch 失败 | `commit_missing` | `release_version` 变化时 |

成功后 `issues.release_commit` 落库，随后创建任务（`origin='auto'`, `base_commit=sha`）。**同步本身不清空 blocked**，只有上述输入变化才清，避免每轮轮询重复请求与重复通知。

### 5.3 自动入队规则（sweep）

每轮 tick 在 `runOnce` 之前执行，`apps/worker` 内新增 `packages/core/src/autofix.ts` 承载纯逻辑：

**候选条件（全部满足）**

- `projects.auto_fix = 1` 且 `projects.enabled = 1`
- 问题绑定到该项目（`issue_project_bindings`，来源绑定即满足）
- 该问题**从未创建过任何任务**（`NOT EXISTS agent_tasks WHERE issue_id = ?`）
- `issues.source_status = 'open'`（不在 Sentry 里已 resolved / ignored 的问题上花钱）
- `issues.autofix_blocked IS NULL`
- 严重度 ≥ 项目 `auto_fix_min_severity`
- `release_version` 非空
- 项目当前非终态自动任务数 < `auto_fix_max_queued`（默认 1）
- 项目当日自动任务成本合计 < `auto_fix_daily_budget_cny`（0 表示不限制）

**「新问题」的边界**：只处理 `last_seen_at >= projects.auto_fix_enabled_at` 的问题。开启自动修复时把当前时间写入 `auto_fix_enabled_at`，重新开启会刷新该时间点；历史积压不自动消费预算，仍可手工修复。**预算（人民币）**：字段与界面都用 CNY。按任务 `created_at` 归属到本地日历日，任务整体计入创建日。当日花费与界面口径一致：

- DeepSeek 模型：从 `task_logs` 的 `result` 事件按 `deepSeekCostFromEvents` 估算 CNY（与运行详情相同）。
- 官方 Anthropic 端点及未知模型：`cost_usd × 7.2`（与运行详情相同；未知模型界面本来显示「成本以账单为准」，预算按折算值执行）。

`cost_usd` 仍是任务的权威累计值，预算判定不新增成本流水表；跨午夜任务可能使当日数字略超，属可接受误差。换算逻辑放进 `packages/shared`，worker 与 renderer 共用一份。

**排序**：严重度从高到低，再按 `last_seen_at` 从新到旧。每轮每项目最多入队到队列上限。

**不重试**：问题一旦产生过任务（无论成功失败），sweep 永不再自动入队；用户仍可手工「重新修复」。

**执行优先级**：tick 选任务时人工任务优先 —— `ORDER BY (origin = 'manual') DESC, updated_at`。这样大量自动任务不会让用户的手动点击排在队尾。

### 5.4 自动审批（不改状态机）

状态机保持不变，PLAN_REVIEW 仍是必经状态，只是可以瞬时通过：

1. `runPlan` 生成 approval 后进入 `PLAN_REVIEW`。
2. 若 `task.origin='auto'` 且 `project.auto_fix_require_approval=0`：
   - 读取 `plan.rootCause.confidence`（`normalizePlan` 已保证缺失时为 `low`）。
   - `confidence` 等级 ≥ `auto_fix_min_confidence`（low<medium<high）→ 内部调用 `decideApproval('approved', decidedBy='auto')`，任务进入 `EXECUTING`。
   - 低于阈值 → 停留在 `PLAN_REVIEW`，发送审批通知，并写日志事件 `autofix_escalated {reason:'low_confidence'}`。
3. `decideApproval` 增加 `actor` 参数，写入 `approvals.decided_by`。
4. 自动批准不发送 `plan_review` 通知；手工任务不受该配置影响，永远需要人工批准。

**自动任务的执行重试**：`max_attempts = 1`（人工任务保持 2）。自动模式下无人值守，`VERIFYING` 失败重跑会让单任务成本翻倍；失败后由用户决定是否重新修复。

### 5.5 冲突模型

- **自动修复必须 worktree**：非 worktree 模式下所有任务共用项目工作区，串行也会留下未提交改动，失败会污染用户仓库。因此 `auto_fix=1` 强制 `use_worktree=1`。
- **worktree 模式下文件级不冲突**：每个任务独立 worktree、独立分支、独立基线 commit。
- **真正的冲突发生在应用补丁时**：两个任务分别修改同一文件，各自测试通过，用户先后应用补丁时冲突。DevPilot 不 merge、不 rebase，冲突交由 git 应用补丁时暴露。
- **执行是串行的**：当前 worker 一次只推进一个任务，所以不会出现两个 agent 同时写同一仓库、抢测试端口的情况。`auto_fix_max_queued` 控制的是积压深度，不是并行度。
- 不开 worktree 的项目即使开启自动修复，也只在配置写入时被强制打开 worktree，不存在「串行但直接改工作区」的自动模式。

### 5.6 IPC 与 UI

**IPC 变更**

- `projects.register` / `projects.update` 新增可选字段：`autoFix`、`autoFixRequireApproval`、`autoFixMinConfidence`、`autoFixMinSeverity`、`autoFixMaxQueued`、`autoFixDailyBudgetCny`。
- `projects.list` 返回上述字段 + 派生统计：`autoFixQueued`（非终态自动任务数）、`autoFixSpentTodayCny`。
- `issues.list` / `issues.get` 返回 `releaseVersion`、`releaseCommit`、`autofixBlocked`。
- 新增 WorkerEvent `{ type: 'autofix_blocked'; projectId: string; count: number; reasons: Record<string, number> }`，用于失效 React Query。
- `TaskNotificationKind` 增加 `autofix_blocked`，按项目汇总，点击打开项目页。

**项目页新增「自动修复」区块**（位于数据源之后、保存按钮之前）

```
自动修复                                    [开关]
同步到的新问题自动进入修复流程

执行前需要人工审批                          [开关]  默认开
关闭后方案自动批准；置信度不足仍会转人工

最低置信度        [中 ▾]      最低严重度   [高 ▾]
队列上限          [1]         每日预算     [¥20]
今日已用 ¥3.20 / ¥20 · 队列 1 个
```

- 开启自动修复时，同一区块显示提示「自动修复强制使用独立 worktree」，并锁定 worktree 开关。
- 关闭审批时才显示「最低置信度」；阈值含义：低 = 全部自动批准，中/高 = 低于阈值转人工。

**问题列表 / 详情**

- 列表状态列之外，只有 `autofix_blocked` 非空的行显示灰色小标记「未自动修复」，tooltip 显示原因（未取到 release / 无权限读取 release / 本地缺少该 commit）。
- 预算用尽、队列已满、严重度不达标**不写 blocked、不显示标记**：它们是项目级/瞬时状态，只在项目页显示（「今日已用 ¥20/¥20 · 队列 1 个」）。置信度不足不产生问题标记，任务停在「等待审批」，由通知告知。
- 问题详情的「工作区」卡片显示基线：`release 1.2.3 @a1b2c3d`；手工任务显示 `默认分支`。
- 不新增 tab，不新增 rail 红点。

### 5.7 通知

- 自动任务不再产生 `plan_review` 通知（自动批准），只保留完成/失败通知。
- 转人工（低置信度）时照常发送 `plan_review` 通知。
- 阻断不逐条弹通知。每轮 sweep 若新增了 blocked 行，**按项目汇总**成一条：`autofix_blocked { projectId, count, reasons }`，每个项目每天最多一条；项目页的「今日已用 / 队列」区块常驻显示实时状态。这是对早前「首次标记发通知」的修正，避免一次同步 50 条无 release 问题时通知风暴。

### 5.8 边界与错误处理

| 场景 | 行为 |
|---|---|
| release 详情无 `lastCommit.id`（且无可用 buildHash） | `commit_missing`，停止 |
| token 无 `org:read` | `release_forbidden`，30 分钟后重试或配置变更时清除 |
| 服务端禁止按 SHA fetch | fetch 失败 → `commit_missing`，停止 |
| 项目关闭 / 删除 | **不新增取消逻辑**：已入队/运行的任务继续跑完；关闭只停止新入队。删除沿用现有约束（有未结束任务禁止删除项目） |
| 自动任务 FAILED | `max_attempts=1`，不自动重试；可人工重新修复（受「从未有任务」规则限制，自动不会再来） |
| 预算用尽 | 本轮不入队，问题保持可入队状态；次日自动恢复 |
| 自动修复开关关闭 / 重新开启 | 不回溯取消已有任务；关闭只停止新入队；重新开启刷新 `auto_fix_enabled_at` 并清除 `release_forbidden` |
| 问题已 resolved / ignored | 不自动修复；不写 blocked、不通知 |

---

## 6. 决策记录

| 决策 | 结论 | 理由 |
|---|---|---|
| 审批关闭的作用域 | 只影响自动创建的任务 | 人工点击时用户在场，免审批会造成意外 |
| 低置信度兜底 | 低于阈值不自动批准，退回人工 | 自动化不能吞掉不确定的改动 |
| 基线来源 | 只用 Sentry release 的 commit | 用户明确要求；避免在错误代码上产出补丁 |
| 解析失败 | 完全停止，不兜底 | 同上；宁可少修不可错修 |
| 入队方式 | tick sweep | 限流、可恢复、数据齐全 |
| 自动审批实现 | 进 PLAN_REVIEW 后立即内部批准 | 不破坏状态机与审批不变量，保留审计 |
| 自动修复与 worktree | 强制开启 worktree | 直接模式下自动修复会污染用户工作区 |
| 并发 | 全局同一时刻只执行一个任务，队列上限 1 | 现有 worker 即串行；单项目最多一个等待中的自动任务 |
| 预算默认值 | ¥20/日/项目，0 = 不限 | 界面与字段统一用人民币 |
| 预算归日 | 任务 `created_at` + 本地日历日 | `cost_usd` 是累计值，不新增成本流水；跨午夜误差可接受 |
| 自动任务重试 | `max_attempts=1` | 无人值守时重跑直接翻倍成本 |
| 历史积压 | 只处理开启之后新出现（或仍在出现）的问题 | 预算花在仍然发生的问题上；基线不会太旧 |
| 阻断通知 | 按项目、每天一条汇总 | 避免逐条通知风暴 |
| 项目关闭 | 不取消任务，只停止新入队 | 与关闭自动修复的语义一致；不新增取消路径 |

---

## 7. 测试

- `packages/core`：
  - 候选筛选：无任务、severity、blocked、队列上限、预算当日边界。
  - 置信度排序与自动批准分支；低于阈值停留 PLAN_REVIEW。
  - `origin='manual'` 时即使关闭审批也不自动批准。
- `packages/connectors`：latest event 的 `release` 提取；release 详情仅取 `lastCommit.id` / `versionInfo.buildHash`。
- `packages/git`：按 commit 建 worktree；commit 不存在时 fetch 一次的调用序列。
- `packages/db`：迁移幂等；`ingest` 不清空已有 `release_version`；`auto_fix_enabled_at` 仅在开关变化时更新。
- `apps/worker`：sweep 不重复入队；blocked 只在输入变化时清除；汇总通知每项目每天一条；关闭项目不清空队列。
- renderer：项目表单开启自动修复时锁定 worktree；问题列表阻断标记渲染。

## 8. 风险

- **token 权限**：release 详情是组织级接口，现有项目级 token 可能 403，届时所有问题都会被标 `release_forbidden`。这是设计内的停止行为，但用户需要在界面看到明确原因。
- **release 未配置**：Vercel 等未配置 Sentry release 的项目，`release_version` 恒为空，自动修复实际不会启动。文档与 UI 必须说清，否则用户会以为功能坏了。
- **按 SHA fetch 的限制**：部分 git 服务端不允许按 SHA 拉取，只能回退为完整 fetch；本设计选择停止并标记，不做完整 fetch。
- **补丁过期**：基于旧 commit 的补丁在 `default_branch` 前进后应用会冲突；这是用户选择 commit 作为基线的直接代价。

## 9. 留给实现者

- sweep 的具体 SQL 与索引（建议在 `issues(autofix_blocked)`、`agent_tasks(origin, status)` 上加索引）。
- release 查询缓存的作用域与失效策略（进程内即可）。
- 阻断原因的文案映射位置（renderer `lib/labels.ts`）。
- 项目页区块的视觉细节与表单校验顺序。
