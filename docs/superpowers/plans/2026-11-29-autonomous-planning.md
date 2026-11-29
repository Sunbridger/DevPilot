# 自治规划与不确定性 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plan 阶段不向人提问；Agent 用证据、假设和可回滚选择自行处理不确定性，人只在终点看结果。

**Architecture:** 扩展 `FixPlan` 的 `assumptions / alternatives / blocked`；prompt 改成自检契约；TaskManager 遇 blocked 直接失败、自动任务遇高影响假设不自动批准；方案页只读展示假设与备选。

**Tech Stack:** Electron 33 + React 18 + TypeScript strict + Claude Agent SDK + Vitest。

**Spec:** `docs/superpowers/specs/2026-11-29-plan-agent-uncertainty-design.html`

## Global Constraints

- Plan 工具面仍只有 Read/Grep/Glob，不新增提问工具。
- 不改任务状态机；blocked 是失败不是等待。
- 自动任务只在置信度达标、无 blocked、无高影响假设时自动批准。
- 手工任务的审批流程不变。
- 新字段全部可选，兼容旧 plan 数据。

## Review Focus

1. **blocked 必须失败**：有 blocked 时不能进入 PLAN_REVIEW，也不能执行代码。
2. **高影响假设不能自动批准**：自动任务即使 confidence 达标也要停下。
3. **旧数据兼容**：没有新字段的 plan 在 UI 与 TaskManager 中正常工作。
4. **假设可见**：方案页必须展示假设与“如果不成立”的后果。
5. **不新增提问入口**：Plan 仍不能向用户发问。

---

### Task 1: FixPlan schema、类型与 Plan prompt

**Files:**
- Modify: `packages/agent/src/schemas/fix-plan.ts`
- Modify: `packages/core/src/task-manager.ts`
- Test: `packages/agent/test/fix-plan.test.ts`

**Interfaces:**
- Produces:
  - `FixPlan.assumptions?: Array<{ statement: string; ifWrong: string; impact: "low" | "high" }>`
  - `FixPlan.alternatives?: Array<{ approach: string; whyNot: string }>`
  - `FixPlan.blocked?: { reason: string; needed: string[] }`
  - `FixPlanSchema` 增加同名可选字段（`additionalProperties: false`）

- [ ] **Step 1: 写失败测试**：`FixPlanSchema` 接受带 assumptions/alternatives/blocked 的对象；仍接受旧对象。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现 schema 与类型**；Plan prompt 的示意 JSON 增加三个字段，并加入规则：不确定先读代码；无法确认的外部信息写 assumptions；多改法选最小可回滚并写 alternatives；缺产品决策/复现时输出 blocked 而不是提问。
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(plan): add assumptions and blocked plan fields"`

---

### Task 2: TaskManager 的 blocked 与自动批准

**Files:**
- Modify: `packages/core/src/task-manager.ts`
- Test: `packages/core/test/task-manager.test.ts`

**Interfaces:**
- Produces：`blocked` 非空时写 `task_logs(kind='error', payload.code='PLAN_BLOCKED')` 并 `move(FAILED)`；自动批准条件为 confidence 达标 && 无 blocked && 无 `impact='high'` 假设；不满足时日志 `autofix_escalated`（reason `low_confidence` 或 `high_impact_assumption`）。

- [ ] **Step 1: 写失败测试**
  - blocked plan：`toPlanReview` 后任务 `FAILED`，日志含 `PLAN_BLOCKED`。
  - 自动任务 + 高影响假设：停在 `PLAN_REVIEW`，不自动批准。
  - 自动任务 + 低影响假设：仍自动批准到 `EXECUTING`。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**：`normalizePlan` 后先判 blocked；auto 分支拆出 `hasHighImpactAssumption`。
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(plan): fail blocked plans and gate auto approval"`

---

### Task 3: 方案页展示假设、备选与 blocked

**Files:**
- Modify: `apps/desktop/src/renderer/lib/types.ts`
- Modify: `apps/desktop/src/renderer/features/runs/plan-review.tsx`
- Test: `apps/desktop/src/renderer/features/runs/plan-review.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 `FixPlan` 字段。
- Produces：`PlanDetails` 在摘要下渲染 blocked 提示（如有）；新增「假设」「备选方案」段落；无字段时整段不渲染。

- [ ] **Step 1: 写失败测试**：render `PlanDetails` with assumptions/alternatives/blocked；断言文案出现。
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**：只读卡片，沿用现有 SectionLabel/Markdown 样式；高影响假设用 warning 文案，blocked 用 danger。
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat(plan): show assumptions and blocked reasons"`

---

### Task 4: 文档与全量验证

- [ ] 更新 `CLAUDE.md`：Plan 自治契约、blocked 失败、自动批准条件。
- [ ] `npm test`、`npm run typecheck`、`npm run build:worker`。
- [ ] Commit `docs: record autonomous planning contract`。
