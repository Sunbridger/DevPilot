import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Maximize2,
  Minimize2,
  Play,
  RotateCcw,
  Square,
} from "lucide-react";
import { Spinner } from "../../components/ui/spinner.tsx";
import type { IssueDetail, TaskDetail, TaskEvent } from "../../lib/types.ts";
import {
  useAgentStatus,
  useProjects,
  useTask,
  useTaskEvents,
} from "../../lib/queries.ts";
import { useIssueActions } from "../issues/actions.ts";
import { IssueOverview } from "../issues/issue-overview.tsx";
import { FLOW_STEPS } from "../../lib/labels.ts";
import { CNY_PER_USD, formatTokens, money } from "../../lib/format.ts";
import {
  deepSeekCostFromEvents,
  formatCny,
} from "../../lib/deepseek-pricing.ts";
import { hasUsage, usageFromEvents } from "../../lib/usage.ts";
import type { UsageTotals } from "../../lib/usage.ts";
import { Button } from "../../components/ui/button.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Card, CardBody, CardHeader, SectionTitle } from "../../components/ui/card.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { Stepper } from "./stepper.tsx";
import { PlanDecision, PlanDetails } from "./plan-review.tsx";
import { LogStream, agentLogEvents } from "./log-stream.tsx";
import { VerifyCard } from "./verify-card.tsx";
import { DiffView } from "./diff-view.tsx";
import {
  currentStepIndex,
  eventsForStep,
  stepState,
  stepStateLabel,
} from "./step-model.ts";
import type { RunStepState } from "./step-model.ts";

const ACTIVE = new Set([
  "QUEUED",
  "PREPARING",
  "PLANNING",
  "PLAN_REVIEW",
  "EXECUTING",
  "VERIFYING",
]);

export function RunSteps({
  issue,
  taskId,
}: {
  issue: IssueDetail;
  taskId?: string;
}) {
  const current =
    (taskId ? issue.tasks.find((task) => task.id === taskId) : undefined) ??
    issue.tasks.find((task) => task.status !== "CANCELLED") ??
    issue.tasks[0] ??
    null;
  const { data: task, isLoading } = useTask(current?.id ?? null);
  const events = useTaskEvents(current?.id ?? null);
  const { data: projects } = useProjects();
  const { data: agentStatus } = useAgentStatus();
  const costReliable = agentStatus?.costReliable ?? true;
  const provider = agentStatus?.provider ?? "anthropic";
  const model = agentStatus?.model ?? null;
  const actions = useIssueActions();
  const [pinned, setPinned] = useState<number | null>(null);
  const project = projects?.find((item) => item.id === issue.projectId) ?? null;
  const useWorktree = project?.useWorktree ?? false;
  const issueCompleted = issue.tasks.some((item) => item.status === "COMPLETED");

  useEffect(() => {
    setPinned(null);
  }, [current?.id]);

  if (issue.tasks.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <Card elevation="raised" className="p-5">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
              <Play className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-label font-semibold text-ink">
                  还没有修复运行
                </h3>
                <Badge>待开始</Badge>
              </div>
              <p className="mt-1 max-w-[560px] text-caption leading-5 text-ink-3">
                {!issue.projectId
                  ? "先在右侧属性栏绑定项目，再开始修复。"
                  : useWorktree
                    ? "开始后会在独立 worktree 中生成方案，等待你审批。"
                    : "开始后会直接在项目工作区生成方案，等待你审批。"}
              </p>
              <Button
                variant="primary"
                size="sm"
                className="mt-3"
                onClick={() => void actions.start(issue)}
              >
                <Play className="size-3.5" />
                开始修复
              </Button>
            </div>
          </div>
        </Card>
        <IssueOverview issue={issue} />
      </div>
    );
  }

  if (!current || isLoading || !task) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const step = pinned ?? currentStepIndex(task, events);
  const active = ACTIVE.has(task.status);
  const taskUsage = usageFromEvents(events);
  // 运行中任务的 task.costUsd 可能还没追上最新 result 事件，优先使用事件汇总。
  const totalCost = taskUsage.costUsd > 0 ? taskUsage.costUsd : task.costUsd;
  const deepSeekCost =
    provider === "custom" ? deepSeekCostFromEvents(events, model) : null;

  return (
    <div className="flex flex-col gap-4">
      <Card elevation="raised">
        <CardHeader
          title="修复运行"
          actions={
            active ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={task.cancelRequested}
                onClick={() => void actions.cancel(task.id, issue.id)}
              >
                <Square className="size-3" />
                取消运行
              </Button>
            ) : issueCompleted ? null : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void actions.start(issue)}
              >
                <RotateCcw className="size-3.5" />
                重新修复
              </Button>
            )
          }
        >
          <span className="font-mono text-micro text-ink-3">
            #{task.id.slice(0, 8)}
          </span>
          {task.cancelRequested ? <Badge tone="warning">取消中</Badge> : null}
        </CardHeader>
        <CardBody className="flex flex-col gap-3">
          <Stepper
            task={task}
            events={events}
            selected={step}
            onSelect={setPinned}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-soft pt-2.5 text-micro text-ink-3">
            <span>本次运行</span>
            {costReliable ? (
              <span title={`按 1 USD = ${CNY_PER_USD} CNY 估算`}>
                成本 <span className="text-ink-2">{money(totalCost)}</span>
              </span>
            ) : deepSeekCost && deepSeekCost.events > 0 ? (
              <span title="按 DeepSeek 官方定价估算（含峰谷价，法定节假日未处理），以账单为准">
                成本{" "}
                <span className="text-ink-2">{formatCny(deepSeekCost.cny)}</span>
              </span>
            ) : (
              <span title="自定义模型端点（如 DeepSeek）不返回准确费用，请以服务商账单为准">
                成本 <span className="text-ink-2">以账单为准</span>
              </span>
            )}
            <span title={usageBreakdown(taskUsage)}>
              Token{" "}
              <span className="text-ink-2">
                {taskUsage.totalTokens > 0
                  ? formatTokens(taskUsage.totalTokens)
                  : "—"}
              </span>
            </span>
          </div>
        </CardBody>
      </Card>

      <StepPanel
        step={step}
        issue={issue}
        task={task}
        events={events}
        useWorktree={useWorktree}
        costReliable={costReliable}
        provider={provider}
        model={model}
        onSelectStep={setPinned}
      />
    </div>
  );
}

const STATE_TONE: Record<
  RunStepState,
  "success" | "accent" | "warning" | "danger" | "neutral"
> = {
  done: "success",
  current: "accent",
  failed: "danger",
  cancelled: "neutral",
  pending: "neutral",
};

function StepPanel({
  step,
  issue,
  task,
  events,
  useWorktree,
  costReliable,
  provider,
  model,
  onSelectStep,
}: {
  step: number;
  issue: IssueDetail;
  task: TaskDetail;
  events: TaskEvent[];
  useWorktree: boolean;
  costReliable: boolean;
  provider: "anthropic" | "custom";
  model: string | null;
  onSelectStep: (index: number) => void;
}) {
  const state = stepState(task, step, events);
  const failedHere =
    task.status === "FAILED" && currentStepIndex(task, events) === step;
  const stepEvents = eventsForStep(events, step);
  const stepUsage = usageFromEvents(stepEvents);
  const stepDeepSeek =
    provider === "custom" ? deepSeekCostFromEvents(stepEvents, model) : null;

  return (
    <Card>
      <CardHeader
        title={FLOW_STEPS[step]?.label ?? ""}
        actions={
          <>
            {hasUsage(stepUsage) ? (
              <UsageChip
                usage={stepUsage}
                costReliable={costReliable}
                deepSeekCost={stepDeepSeek}
              />
            ) : null}
            {task.status === "PLAN_REVIEW" && step === 1 ? (
              <Button variant="ghost" size="xs" onClick={() => onSelectStep(2)}>
                去审批
              </Button>
            ) : null}
          </>
        }
      >
        <Badge tone={STATE_TONE[state]}>{stepStateLabel(state)}</Badge>
      </CardHeader>
      <CardBody className="flex flex-col gap-3">
        {failedHere ? <FailureNotice task={task} events={events} /> : null}

        <StepBody
          step={step}
          issue={issue}
          task={task}
          events={events}
          useWorktree={useWorktree}
        />
        <StepLogs events={eventsForStep(events, step)} />
      </CardBody>
    </Card>
  );
}

function StepBody({
  step,
  issue,
  task,
  events,
  useWorktree,
}: {
  step: number;
  issue: IssueDetail;
  task: TaskDetail;
  events: TaskEvent[];
  useWorktree: boolean;
}) {
  switch (step) {
    case 0:
      return <IssueStep issue={issue} task={task} useWorktree={useWorktree} />;
    case 1:
      return task.plan ? (
        <PlanDetails plan={task.plan} />
      ) : (
        <Waiting text="方案尚未生成。生成后会出现在这里。" />
      );
    case 2:
      return <PlanDecision task={task} useWorktree={useWorktree} />;
    case 3:
      return <FixStep task={task} useWorktree={useWorktree} />;
    case 4:
      return task.baseline || task.verify ? (
        <VerifyCard baseline={task.baseline} verify={task.verify} />
      ) : (
        <Waiting text="自测尚未运行。方案批准并完成代码修改后会执行项目测试。" />
      );
    case 5:
      return <DoneStep task={task} events={events} />;
    default:
      return null;
  }
}

function IssueStep({
  issue,
  task,
  useWorktree,
}: {
  issue: IssueDetail;
  task: TaskDetail;
  useWorktree: boolean;
}) {
  const preparing = task.status === "QUEUED" || task.status === "PREPARING";

  return (
    <div className="flex flex-col gap-3">
      <IssueOverview issue={issue} />
      {preparing ? (
        <div className="flex items-center gap-2 rounded-control bg-canvas px-4 py-3 text-caption text-ink-3">
          <Spinner className="size-3.5 text-accent" />
          {useWorktree
            ? "正在准备独立 worktree 与项目环境，完成后进入方案生成。"
            : "正在准备项目环境，完成后进入方案生成。"}
        </div>
      ) : null}
    </div>
  );
}

function FixStep({
  task,
  useWorktree,
}: {
  task: TaskDetail;
  useWorktree: boolean;
}) {
  if (
    task.status === "QUEUED" ||
    task.status === "PREPARING" ||
    task.status === "PLANNING" ||
    task.status === "PLAN_REVIEW"
  ) {
    return (
      <Waiting
        text={
          useWorktree
            ? "修复尚未开始。方案批准后，Agent 会在独立 worktree 中修改代码。"
            : "修复尚未开始。方案批准后，Agent 会直接在项目工作区修改代码。"
        }
      />
    );
  }
  if (task.status === "FAILED") {
    return <Waiting text="修复阶段失败，错误与执行日志见下方。" />;
  }
  if (task.status === "CANCELLED") {
    return <Waiting text="任务已取消。" />;
  }
  if (task.status === "COMPLETED") {
    return <Waiting text="修复已完成。改动与 patch 在「完成」步骤查看。" />;
  }
  if (task.status === "VERIFYING") {
    return <Waiting text="代码修改已完成，正在运行自测。" />;
  }
  return (
    <Waiting
      text={
        useWorktree
          ? "Agent 正在独立 worktree 中修改代码。下方是这一阶段的执行日志。"
          : "Agent 正在项目工作区中修改代码。下方是这一阶段的执行日志。"
      }
    />
  );
}

function DoneStep({
  task,
  events,
}: {
  task: TaskDetail;
  events: TaskEvent[];
}) {
  if (task.status === "COMPLETED") {
    return (
      <div className="flex flex-col gap-3">
        <section className="rounded-control border border-success/25 bg-success-soft px-4 py-3 text-label text-success">
          修复完成。可以查看下方改动，或复制 patch。
        </section>
        <DiffView diff={task.diff} />
        {task.plan ? (
          <section className="rounded-control bg-canvas p-4">
            <SectionTitle className="mb-1.5">已批准的方案</SectionTitle>
            <p className="text-caption leading-5 text-ink-2">{task.plan.summary}</p>
          </section>
        ) : null}
      </div>
    );
  }
  if (task.status === "FAILED") {
    const failedStep =
      FLOW_STEPS[currentStepIndex(task, events)]?.label ?? "修复";
    return (
      <Waiting
        text={`任务失败，失败发生在「${failedStep}」步骤。点击该步骤查看错误与执行日志。`}
      />
    );
  }
  if (task.status === "CANCELLED") {
    return <Waiting text="任务已取消。" />;
  }
  return <Waiting text="任务尚未结束。" />;
}

function FailureNotice({
  task,
  events,
}: {
  task: TaskDetail;
  events: TaskEvent[];
}) {
  const lastError = [...events].reverse().find((event) => event.kind === "error");
  let code = task.errorCode;
  let message = task.errorMessage;
  if (lastError?.payload) {
    try {
      const payload = JSON.parse(lastError.payload) as {
        code?: unknown;
        message?: unknown;
      };
      code ??= typeof payload.code === "string" ? payload.code : null;
      message ??= typeof payload.message === "string" ? payload.message : null;
    } catch {
      /* 保留 task 上的错误信息 */
    }
  }

  return (
    <section className="flex items-start gap-2.5 rounded-control border border-danger/25 bg-danger-soft px-4 py-3">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
      <div className="min-w-0 flex-1">
        <p className="text-label font-medium text-danger">{code ?? "修复失败"}</p>
        <p className="mt-0.5 text-caption text-danger/90">
          {message ?? "查看下方执行日志了解失败原因。"}
        </p>
      </div>
    </section>
  );
}

function StepLogs({ events }: { events: TaskEvent[] }) {
  const visible = agentLogEvents(events);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [expanded]);

  if (visible.length === 0) return null;

  if (expanded) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="执行日志"
        className="fixed inset-0 z-[70] flex flex-col bg-app"
      >
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface px-4">
          <SectionTitle className="font-semibold text-ink">
            执行日志
          </SectionTitle>
          <span className="text-micro text-ink-3 tabular">{visible.length}</span>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => setExpanded(false)}
          >
            <Minimize2 className="size-3.5" />
            收起
          </Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col p-4">
          <LogStream events={visible} />
        </div>
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-2 rounded-control border border-line bg-canvas p-3">
      <div className="flex h-6 items-center gap-1.5">
        <SectionTitle className="font-semibold text-ink">执行日志</SectionTitle>
        <span className="text-micro text-ink-3 tabular">{visible.length}</span>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label="展开执行日志"
          title="展开执行日志"
          className="ml-auto inline-flex size-6 items-center justify-center rounded text-ink-3 transition-colors hover:bg-surface-hover hover:text-ink"
        >
          <Maximize2 className="size-3.5" />
        </button>
      </div>
      <div className="flex h-[clamp(360px,50vh,640px)] min-h-0 flex-col">
        <LogStream events={visible} />
      </div>
    </section>
  );
}

function UsageChip({
  usage,
  costReliable,
  deepSeekCost,
}: {
  usage: UsageTotals;
  costReliable: boolean;
  deepSeekCost: { cny: number; events: number } | null;
}) {
  const deepSeekPriced = !costReliable && deepSeekCost && deepSeekCost.events > 0;
  return (
    <span
      className="text-micro text-ink-3"
      title={
        costReliable
          ? `按 1 USD = ${CNY_PER_USD} CNY 估算 · ${usageBreakdown(usage)}`
          : deepSeekPriced
            ? `按 DeepSeek 官方定价估算（含峰谷价，法定节假日未处理），以账单为准 · ${usageBreakdown(usage)}`
            : `自定义模型端点不返回准确费用，成本以账单为准 · ${usageBreakdown(usage)}`
      }
    >
      {costReliable ? (
        <>
          成本 <span className="text-ink-2">{money(usage.costUsd)}</span>
          <span className="mx-1 text-ink-faint">·</span>
        </>
      ) : deepSeekPriced ? (
        <>
          成本{" "}
          <span className="text-ink-2">{formatCny(deepSeekCost!.cny)}</span>
          <span className="mx-1 text-ink-faint">·</span>
        </>
      ) : null}
      Token{" "}
      <span className="text-ink-2">
        {usage.totalTokens > 0 ? formatTokens(usage.totalTokens) : "—"}
      </span>
    </span>
  );
}

function usageBreakdown(usage: UsageTotals): string {
  if (usage.totalTokens === 0) return "暂无 token 数据";
  return [
    `输入 ${formatTokens(usage.inputTokens)}`,
    `输出 ${formatTokens(usage.outputTokens)}`,
    `缓存读 ${formatTokens(usage.cacheReadTokens)}`,
    `缓存写 ${formatTokens(usage.cacheCreationTokens)}`,
  ].join(" · ");
}

function Waiting({ text }: { text: string }) {
  return (
    <div className="rounded-control bg-canvas px-4 py-6 text-caption text-ink-3">
      {text}
    </div>
  );
}
