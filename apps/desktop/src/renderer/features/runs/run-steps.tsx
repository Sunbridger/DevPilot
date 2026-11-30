import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Maximize2,
  Minimize2,
  RotateCcw,
  Terminal,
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
import { FLOW_STEPS, TASK_LABEL } from "../../lib/labels.ts";
import { duration } from "../../lib/format.ts";
import { Button } from "../../components/ui/button.tsx";
import { Card, SectionTitle } from "../../components/ui/card.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { cn } from "../../lib/utils.ts";
import { Stepper } from "./stepper.tsx";
import {
  PlanDetails,
  PlanDiscussion,
  PlanGateNotice,
} from "./plan-review.tsx";
import { MemoryRefsCard, memoryRefsFromEvents } from "./memory-refs.tsx";
import { LogStream, agentLogEvents } from "./log-stream.tsx";
import { PromptLogs } from "./prompt-logs.tsx";
import { VerifyCard } from "./verify-card.tsx";
import { DiffView } from "./diff-view.tsx";
import { MergeAction } from "./merge-dialog.tsx";
import { PostmortemCard } from "./postmortem-card.tsx";
import {
  currentStepIndex,
  eventsForStep,
  showsFailure,
} from "./step-model.ts";
import { runCost, runElapsedMs } from "./run-summary.ts";
import { fixActivity } from "./fix-activity.ts";
import { stepElapsedMs } from "./step-model.ts";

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
  planDraft,
  onPlanDraftChange,
  onApprove,
  approving,
}: {
  issue: IssueDetail;
  taskId?: string;
  planDraft: string;
  onPlanDraftChange: (value: string) => void;
  onApprove?: () => void;
  approving?: boolean;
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
        <p className="px-1 text-caption leading-5 text-ink-3">
          {!issue.projectId
            ? "尚未开始修复。先在右侧属性栏绑定项目。"
            : useWorktree
              ? "尚未开始修复。开始后会在独立 worktree 中生成方案，等待你审批。"
              : "尚未开始修复。开始后会在项目工作区生成方案，等待你审批。"}
        </p>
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

  const currentStep = currentStepIndex(task, events);
  const step =
    pinned ??
    (task.status === "FAILED" && currentStep === 0
      ? 0
      : Math.max(1, currentStep));
  const active = ACTIVE.has(task.status);
  const elapsed = runElapsedMs(task, events);
  const cost = runCost(task, events, agentStatus);
  const failedHere = showsFailure(task.status, pinned, currentStep);

  return (
    <div className="flex flex-col gap-3">
      <details className="overflow-hidden rounded-card border border-line bg-surface">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-left hover:bg-surface-hover">
          <ChevronRight className="size-3.5 shrink-0 text-ink-3" />
          <span className="text-label font-medium text-ink">问题背景</span>
          <span className="ml-auto text-caption text-ink-3">描述与堆栈</span>
        </summary>
        <div className="border-t border-line-soft">
          <IssueOverview issue={issue} bare />
        </div>
      </details>

      <Card elevation="raised" className="overflow-hidden">
      <header className="flex flex-wrap items-center gap-2 border-b border-line-soft px-5 py-3">
        <span className="text-label font-medium text-ink">修复运行</span>
        <span className="font-mono text-caption text-ink-3">
          #{task.id.slice(0, 8)}
        </span>
        <span className="text-caption text-ink-3">{TASK_LABEL[task.status]}</span>
        {elapsed !== null ? (
          <span className="font-mono text-caption text-ink-3 tabular">
            {duration(elapsed)}
          </span>
        ) : null}
        {cost ? (
          <span className="font-mono text-caption text-ink-3 tabular" title={cost.title}>
            {cost.text}
          </span>
        ) : null}
        {task.cancelRequested ? (
          <span className="text-caption text-warning-ink">取消中</span>
        ) : null}
        {active || issueCompleted ? null : (
          <div className="ml-auto">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void actions.start(issue)}
            >
              <RotateCcw className="size-3.5" />
              重新修复
            </Button>
          </div>
        )}
      </header>

      <div className="border-b border-line-soft px-5 py-4">
        <Stepper
          task={task}
          events={events}
          selected={step}
          onSelect={setPinned}
          provider={provider}
          model={model}
          costReliable={costReliable}
        />
      </div>

      <div className="flex flex-col gap-4 px-5 py-4">
        {failedHere ? <FailureNotice task={task} events={events} /> : null}
        {task.status === "QUEUED" || task.status === "PREPARING" ? (
          <div className="flex items-center gap-2 rounded-control bg-canvas px-4 py-3 text-caption text-ink-3">
            <Spinner className="size-3.5 text-accent" />
            {useWorktree
              ? "正在准备独立 worktree 与项目环境，完成后进入方案生成。"
              : "正在准备项目环境，完成后进入方案生成。"}
          </div>
        ) : null}
        <div
          id="run-step-panel"
          role="tabpanel"
          aria-label={FLOW_STEPS[step]?.label ?? "修复步骤"}
        >
          <StepBody
            step={step}
            issue={issue}
            task={task}
            events={events}
            useWorktree={useWorktree}
            onApprove={onApprove}
            approving={approving}
          />
        </div>
        <StepPanels
          task={task}
          events={eventsForStep(events, step)}
          planStep={step === 1 && Boolean(task.plan)}
          draft={planDraft}
          onDraftChange={onPlanDraftChange}
        />
      </div>
      </Card>
    </div>
  );
}

function StepBody({
  step,
  issue,
  task,
  events,
  useWorktree,
  onApprove,
  approving,
}: {
  step: number;
  issue: IssueDetail;
  task: TaskDetail;
  events: TaskEvent[];
  useWorktree: boolean;
  onApprove?: () => void;
  approving?: boolean;
}) {
  switch (step) {
    case 1:
      return task.plan ? (
        <div className="flex flex-col gap-3">
          <PlanDetails
            plan={task.plan}
            onApprove={onApprove}
            approving={approving}
            approveDisabled={task.status !== "PLAN_REVIEW"}
          />
          <PlanGateNotice plan={task.plan} />
        </div>
      ) : (
        <Waiting text="方案尚未生成。生成后会出现在这里。" />
      );
    case 2:
      return (
        <FixStep
          task={task}
          events={events}
          useWorktree={useWorktree}
        />
      );
    case 3:
      return task.baseline || task.verify ? (
        <VerifyCard baseline={task.baseline} verify={task.verify} />
      ) : (
        <Waiting text="自测尚未运行。方案批准并完成代码修改后会执行项目测试。" />
      );
    case 4:
      return <DoneStep task={task} events={events} />;
    default:
      return null;
  }
}

function FixStep({
  task,
  events,
  useWorktree,
}: {
  task: TaskDetail;
  events: TaskEvent[];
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
  const activity = fixActivity(eventsForStep(events, 2));
  const elapsed = stepElapsedMs(events)[2] ?? 0;
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-control border border-line bg-surface px-4 py-3">
        <div className="flex items-center gap-2 text-caption text-ink-3">
          <Spinner className="size-3.5 text-accent" />
          <span className="font-medium text-ink-2">正在修改代码</span>
          {elapsed > 0 ? (
            <span className="ml-auto font-mono tabular">
              {duration(elapsed)}
            </span>
          ) : null}
        </div>
        <p className="mt-2 truncate font-mono text-caption text-ink-2">
          {activity.tool
            ? `${activity.tool}${activity.target ? ` ${activity.target}` : ""}`
            : "等待 Agent 输出…"}
        </p>
        <p className="mt-0.5 text-caption text-ink-3 tabular">
          已改 {activity.files} 个文件 ·{" "}
          {useWorktree ? "独立 worktree" : "项目工作区"}
        </p>
      </div>
      <p className="text-caption text-ink-3">
        工具调用时间线与执行日志在下方「执行日志」中。
      </p>
    </div>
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
      <div className="flex flex-col gap-4">
        <Card className="overflow-hidden">
          <div className="flex items-center gap-3 border-b border-line-soft px-4 py-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-success-soft">
              <CheckCircle2 className="size-4 text-success-ink" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-label font-medium text-ink">修复完成</p>
              <p className="mt-0.5 text-caption text-ink-3">
                自测通过，改动与测试结果见下方
              </p>
            </div>
            <span className="text-caption text-ink-3">任务 #{task.id.slice(0, 8)}</span>
          </div>
          <div className="divide-y divide-line-soft">
            <PostmortemCard taskId={task.id} />
            <MergeAction task={task} />
          </div>
        </Card>
        <DiffView diff={task.diff} />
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
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger-ink" />
      <div className="min-w-0 flex-1">
        <p className="text-label font-medium text-danger-ink">{code ?? "修复失败"}</p>
        <p className="mt-0.5 text-caption text-danger-ink">
          {message ?? "查看下方执行日志了解失败原因。"}
        </p>
      </div>
    </section>
  );
}

type StepPanelKey = "memory" | "discussion" | "prompts" | "logs";

function StepPanels({
  task,
  events,
  planStep,
  draft,
  onDraftChange,
}: {
  task: TaskDetail;
  events: TaskEvent[];
  planStep: boolean;
  draft: string;
  onDraftChange: (value: string) => void;
}) {
  const refs = memoryRefsFromEvents(events);
  const promptCount = events.filter((event) => event.kind === "prompt").length;
  const logCount = agentLogEvents(events).length;
  const discussionCount = (task.planHistory ?? []).filter(
    (entry) => entry.comment,
  ).length;

  const tabs: Array<{ key: StepPanelKey; label: string; count: number }> = [
    ...(planStep && refs.length > 0
      ? [{ key: "memory" as const, label: "参考复盘", count: refs.length }]
      : []),
    ...(planStep
      ? [
          {
            key: "discussion" as const,
            label: "方案讨论",
            count: discussionCount,
          },
        ]
      : []),
    ...(promptCount > 0
      ? [{ key: "prompts" as const, label: "模型提示词", count: promptCount }]
      : []),
    ...(logCount > 0
      ? [{ key: "logs" as const, label: "执行日志", count: logCount }]
      : []),
  ];

  const defaultTab: StepPanelKey =
    planStep && task.status === "PLAN_REVIEW"
      ? discussionCount > 0
        ? "discussion"
        : refs.length > 0
          ? "memory"
          : "discussion"
      : logCount > 0
        ? "logs"
        : (tabs[0]?.key ?? "logs");
  const [active, setActive] = useState<StepPanelKey>(defaultTab);
  useEffect(() => {
    setActive(defaultTab);
  }, [task.id, task.status, defaultTab]);
  if (tabs.length === 0) return null;
  const activeTab = tabs.some((tab) => tab.key === active)
    ? active
    : tabs[0]!.key;

  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="flex items-center gap-1 overflow-x-auto border-b border-line px-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActive(tab.key)}
            className={cn(
              "relative flex h-10 shrink-0 items-center gap-1.5 px-2 text-caption transition-colors",
              activeTab === tab.key
                ? "font-medium text-ink"
                : "text-ink-3 hover:text-ink",
            )}
          >
            {tab.label}
            <span className="rounded-full bg-surface-selected px-1.5 text-micro text-ink-3 tabular">
              {tab.count}
            </span>
            {activeTab === tab.key ? (
              <span className="absolute right-2 bottom-0 left-2 h-0.5 rounded-full bg-accent" />
            ) : null}
          </button>
        ))}
      </div>
      <div className="p-4">
        {activeTab === "memory" ? (
          <MemoryRefsCard refs={refs} embedded />
        ) : activeTab === "discussion" ? (
          <PlanDiscussion
            task={task}
            draft={draft}
            onDraftChange={onDraftChange}
            embedded
          />
        ) : activeTab === "prompts" ? (
          <PromptLogs events={events} embedded />
        ) : (
          <StepLogs events={events} embedded />
        )}
      </div>
    </section>
  );
}

function StepLogs({
  events,
  embedded = false,
}: {
  events: TaskEvent[];
  embedded?: boolean;
}) {
  const visible = agentLogEvents(events);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const expanded = embedded || open;

  useEffect(() => {
    if (!full) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFull(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [full]);

  if (visible.length === 0) return null;
  const errors = visible.filter((event) => event.kind === "error").length;

  return (
    <>
      <section
        className={
          embedded
            ? ""
            : "overflow-hidden rounded-card border border-line bg-surface"
        }
      >
        <div
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setOpen((value) => !value);
            }
          }}
          className={
            embedded
              ? "hidden"
              : "flex cursor-pointer items-center gap-2 px-4 py-2.5 hover:bg-surface-hover"
          }
        >
          <Terminal className="size-4 shrink-0 text-ink-3" />
          <span className="text-label font-medium text-ink">执行日志</span>
          <span className="rounded-full bg-surface-selected px-1.5 text-micro text-ink-3 tabular">
            {visible.length}
          </span>
          {errors > 0 ? (
            <span className="text-caption text-danger-ink">{errors} 个错误</span>
          ) : null}
          <span className="ml-auto min-w-0 truncate text-caption text-ink-3">
            Agent 消息、工具调用与错误
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {open ? (
              <ChevronUp className="size-3.5 text-ink-3" />
            ) : (
              <ChevronDown className="size-3.5 text-ink-3" />
            )}
            <IconButton
              aria-label="全屏查看执行日志"
              title="全屏查看"
              onClick={(event) => {
                event.stopPropagation();
                setFull(true);
              }}
            >
              <Maximize2 className="size-3.5" />
            </IconButton>
          </div>
        </div>
        {expanded ? (
          <div
            className={
              embedded
                ? "flex h-[clamp(360px,50vh,640px)] flex-col bg-canvas/40 p-2"
                : "flex h-[clamp(360px,50vh,640px)] flex-col border-t border-line-soft bg-canvas/40 p-2"
            }
          >
            <LogStream events={visible} framed={false} />
          </div>
        ) : null}
      </section>

      {full ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="执行日志"
          className="fixed inset-0 z-[70] flex flex-col bg-app"
        >
          <header className="drag-region flex h-10 shrink-0 items-center gap-2 border-b border-line bg-canvas pr-3 pl-[76px]">
            <div className="no-drag flex min-w-0 items-center gap-2">
              <SectionTitle className="font-medium text-ink">
                执行日志
              </SectionTitle>
              <span className="font-mono text-caption text-ink-3 tabular">
                {visible.length}
              </span>
            </div>
            <div className="no-drag ml-auto">
              <Button variant="ghost" size="sm" onClick={() => setFull(false)}>
                <Minimize2 className="size-3.5" />
                收起
              </Button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-hidden">
            <div className="mx-auto flex h-full w-full max-w-[1200px] flex-col px-6 py-4">
              <LogStream events={visible} framed={false} />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function Waiting({ text }: { text: string }) {
  return (
    <div className="rounded-control bg-canvas px-4 py-6 text-caption text-ink-3">
      {text}
    </div>
  );
}
