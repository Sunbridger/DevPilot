import { useEffect, useState } from "react";
import {
  Check,
  ChevronRight,
  CircleStop,
  MoreHorizontal,
  PanelRight,
  Pencil,
  Play,
  Trash2,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { navActions } from "../../app/navigation.ts";
import {
  useAgentStatus,
  useIssue,
  useTask,
  useTaskEvents,
} from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { SOURCE_LABEL, STAGE_LABEL, TRIGGER_LABEL } from "../../lib/labels.ts";
import type { IssueStage } from "@devpilot/shared";
import type { TaskStatus } from "../../lib/types.ts";
import { humanError } from "../../lib/errors.ts";
import { isRunningTaskStatus } from "../../lib/issue-status.ts";
import { usageFromEvents } from "../../lib/usage.ts";
import {
  deepSeekCostFromEvents,
  formatCny,
} from "../../lib/deepseek-pricing.ts";
import { StatusIcon } from "../../components/ui/status-icon.tsx";
import {
  CNY_PER_USD,
  dateTime,
  duration,
  money,
} from "../../lib/format.ts";
import { Button } from "../../components/ui/button.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { Menu, MenuItem, MenuSeparator } from "../../components/ui/menu.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";
import { Tooltip } from "../../components/ui/tooltip.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { useIssueActions } from "./actions.ts";
import { planGate } from "../../lib/plan-gate.ts";
import { PropertiesPanel } from "./properties-panel.tsx";
import { IssueEditDialog } from "./issue-edit-dialog.tsx";
import { RunSteps } from "../runs/run-steps.tsx";
import { stepElapsedMs } from "../runs/step-model.ts";

const ACTIVE = new Set([
  "QUEUED",
  "PREPARING",
  "PLANNING",
  "PLAN_REVIEW",
  "EXECUTING",
  "VERIFYING",
]);

/**
 * 详情页顶部按任务状态展示更细的阶段：
 * PLANNING 与 PLAN_REVIEW 在 stageOf 里同属方案阶段，但一个在生成、一个在等你审批。
 */
const HEADER_STATE: Record<
  TaskStatus,
  { stage: IssueStage; label: string; cancelled?: boolean }
> = {
  QUEUED: { stage: "todo", label: "排队中" },
  PREPARING: { stage: "todo", label: "准备工作区" },
  PLANNING: { stage: "executing", label: "生成方案" },
  PLAN_REVIEW: { stage: "plan_review", label: "方案待审" },
  EXECUTING: { stage: "executing", label: "修复中" },
  VERIFYING: { stage: "verifying", label: "自测中" },
  COMPLETED: { stage: "completed", label: "已完成" },
  FAILED: { stage: "failed", label: "失败" },
  CANCELLED: { stage: "todo", label: "已取消", cancelled: true },
};

const SEVERITY_LABEL: Record<string, string> = {
  critical: "临界",
  high: "高",
  medium: "中",
  low: "低",
  info: "信息",
};

export function IssueDetailView({
  id,
  taskId,
}: {
  id: string;
  taskId?: string;
}) {
  const { data: issue, isLoading, error } = useIssue(id);
  const actions = useIssueActions();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showProperties, setShowProperties] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 1100,
  );
  const [planDraft, setPlanDraft] = useState("");
  const [approving, setApproving] = useState(false);

  // 总成本与步骤成本用同一口径（事件汇总 + 同一估算），避免头部与节点对不上。
  const { data: agentStatus } = useAgentStatus();
  const activeTask =
    issue?.tasks.find((task) => ACTIVE.has(task.status)) ?? null;
  const { data: activeTaskDetail } = useTask(activeTask?.id ?? null);
  const approvalGate = planGate(activeTaskDetail?.plan ?? null);
  useEffect(() => {
    setPlanDraft("");
  }, [activeTask?.id]);
  const summaryTask =
    issue?.tasks.find((item) => item.id === taskId) ??
    issue?.tasks.reduce<(typeof issue.tasks)[number] | null>(
      (latest, item) =>
        !latest || (item.startedAt ?? 0) > (latest.startedAt ?? 0)
          ? item
          : latest,
      null,
    ) ??
    null;
  const summaryEvents = useTaskEvents(summaryTask?.id ?? null);
  const summaryUsage = usageFromEvents(summaryEvents);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3 p-6">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="mt-4 h-40 w-full" />
      </div>
    );
  }

  if (error || !issue) {
    return (
      <EmptyState
        title="问题不存在"
        description={error ? humanError(error) : "它可能已经被删除。"}
      />
    );
  }

  // 一个问题成功修复过一次就不再提供「重新修复」。
  const completed = issue.tasks.some((task) => task.status === "COMPLETED");
  const terminal = issue.latestTaskStatus
    ? ["COMPLETED", "FAILED", "CANCELLED"].includes(issue.latestTaskStatus)
    : false;

  const issueId = issue.id;
  const taskStatus =
    activeTaskDetail?.status ?? issue.taskStatus ?? issue.latestTaskStatus;
  const headerState = taskStatus
    ? HEADER_STATE[taskStatus]
    : { stage: issue.stage, label: STAGE_LABEL[issue.stage] };

  async function approvePlan() {
    const approvalId = activeTaskDetail?.approvalId;
    if (!approvalId || approving) return;
    setApproving(true);
    try {
      const comment = planDraft.trim() || "批准并执行";
      await call("tasks.approvePlan", {
        taskId: activeTaskDetail.id,
        approvalId,
        comment,
      });
      toast.success("已批准，开始修复");
      setPlanDraft("");
      actions.refresh(issueId);
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setApproving(false);
    }
  }
  // 与步骤条同一口径：各步纯执行耗时之和，不含等待审批。
  // 事件尚未加载时退回到任务墙钟时间。
  const executedMs = stepElapsedMs(summaryEvents).reduce(
    (sum, value) => sum + value,
    0,
  );
  const taskElapsed =
    executedMs > 0
      ? executedMs
      : summaryTask?.startedAt
        ? (summaryTask.finishedAt ?? Date.now()) - summaryTask.startedAt
        : null;
  const summaryCost = (() => {
    if (!summaryTask) return null;
    if (agentStatus?.costReliable ?? true) {
      const usd =
        summaryUsage.costUsd > 0 ? summaryUsage.costUsd : summaryTask.costUsd;
      return {
        text: money(usd),
        title: `按 1 USD = ${CNY_PER_USD} CNY 估算；以账单为准`,
      };
    }
    const estimated =
      agentStatus?.provider === "custom"
        ? deepSeekCostFromEvents(summaryEvents, agentStatus.model ?? null)
        : null;
    if (estimated && estimated.events > 0) {
      return {
        text: formatCny(estimated.cny),
        title: "按 DeepSeek 官方定价估算（含峰谷价），以账单为准",
      };
    }
    return {
      text: "以账单为准",
      title: "自定义模型端点不返回准确费用",
    };
  })();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-line bg-surface px-6 pt-3 pb-4">
        <div className="flex items-center gap-2 text-caption text-ink-3">
          <StatusIcon
            stage={headerState.stage}
            cancelled={"cancelled" in headerState ? headerState.cancelled : false}
            running={
              activeTask ? isRunningTaskStatus(activeTask.status) : false
            }
            size={14}
          />
          <span className="font-medium text-ink-2">{headerState.label}</span>
          <span className="h-3 w-px bg-line" />
          <span
            className={issue.projectName ? "truncate" : "truncate text-warning"}
          >
            {issue.projectName ?? "未绑定项目"}
          </span>
          <ChevronRight className="size-3 shrink-0" />
          <span className="font-mono">{issue.identifier}</span>
          {issue.latestTaskStatus === "CANCELLED" ? (
            <span className="text-ink-faint">· 上次已取消</span>
          ) : null}

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {activeTask ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void actions.cancel(activeTask.id, issue.id)}
                disabled={activeTask.cancelRequested}
              >
                <CircleStop className="size-3.5" />
                {activeTask.cancelRequested ? "取消中…" : "取消运行"}
              </Button>
            ) : completed ? null : (
              <Button
                variant="primary"
                size="sm"
                disabled={!issue.projectId}
                title={issue.projectId ? undefined : "请先在「编辑问题」里绑定项目"}
                onClick={() => void actions.start(issue)}
              >
                <Play className="size-3.5" />
                {terminal ? "重新修复" : "开始修复"}
              </Button>
            )}
            {activeTask?.status === "PLAN_REVIEW" &&
            activeTaskDetail?.approvalId ? (
              <Button
                variant="primary"
                size="sm"
                disabled={approving || approvalGate.disabled}
                title={
                  approvalGate.reason
                    ? `${approvalGate.reason} ${approvalGate.guidance}`
                    : planDraft.trim()
                      ? "批准方案，讨论区输入的内容会一并保存为审批备注"
                      : "批准方案并开始修复"
                }
                onClick={() => void approvePlan()}
              >
                {approving ? (
                  <Spinner className="text-primary-foreground" />
                ) : (
                  <Check className="size-3.5" />
                )}
                批准并执行
              </Button>
            ) : null}
            <Menu
              align="end"
              trigger={
                <IconButton aria-label="更多操作">
                  <MoreHorizontal className="size-4" />
                </IconButton>
              }
            >
              <MenuItem onClick={() => setEditOpen(true)}>
                <span className="inline-flex items-center gap-2">
                  <Pencil className="size-3.5" /> 编辑问题
                </span>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                danger
                disabled={Boolean(activeTask)}
                shortcut={activeTask ? "运行中" : undefined}
                onClick={() => setConfirmDelete(true)}
              >
                <span className="inline-flex items-center gap-2">
                  <Trash2 className="size-3.5" /> 删除问题
                </span>
              </MenuItem>
            </Menu>
            <Tooltip
              content={showProperties ? "隐藏属性栏" : "显示属性栏"}
              side="bottom"
            >
              <IconButton
                aria-label="切换属性栏"
                active={showProperties}
                onClick={() => setShowProperties((value) => !value)}
              >
                <PanelRight className="size-4" />
              </IconButton>
            </Tooltip>
          </div>
        </div>

        <h1 className="mt-3 max-w-[920px] text-[28px] leading-[34px] font-medium tracking-[-0.01em] text-ink">
          {issue.title}
        </h1>

        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-3">
          <span>
            严重度{" "}
            <span className="text-ink-2">
              {SEVERITY_LABEL[issue.severity] ?? issue.severity}
            </span>
          </span>
          <span className="text-ink-faint">·</span>
          <span>
            来源{" "}
            <span className="text-ink-2">
              {SOURCE_LABEL[issue.source] ?? issue.source}
            </span>
          </span>
          <span className="text-ink-faint">·</span>
          <span>
            创建于{" "}
            <span className="font-mono text-ink-2 tabular">
              {dateTime(issue.createdAt)}
            </span>
          </span>
          {summaryTask ? (
            <>
              <span className="text-ink-faint">·</span>
              <span title="手工触发或自动修复入队">
                触发{" "}
                <span className="text-ink-2">
                  {TRIGGER_LABEL[summaryTask.origin ?? "manual"] ?? "手动"}
                </span>
              </span>
            </>
          ) : null}
          {summaryTask && taskElapsed !== null ? (
            <>
              <span className="mx-1 h-3 w-px bg-line" />
              <span title="各步骤执行耗时之和，不含等待审批">
                执行{" "}
                <span className="font-mono text-ink-2 tabular">
                  {duration(taskElapsed)}
                </span>
              </span>
              {summaryCost ? (
                <>
                  <span className="text-ink-faint">·</span>
                  <span title={summaryCost.title}>
                    成本{" "}
                    <span className="font-mono text-ink-2 tabular">
                      {summaryCost.text}
                    </span>
                  </span>
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-scroll bg-canvas [scrollbar-gutter:stable]">
          <div className="mx-auto w-full max-w-[1040px] px-6 py-6">
            <RunSteps
              issue={issue}
              taskId={taskId}
              planDraft={planDraft}
              onPlanDraftChange={setPlanDraft}
              onApprove={() => void approvePlan()}
              approving={approving}
            />
          </div>
        </div>

        {showProperties ? (
          <>
            <button
              type="button"
              aria-label="收起属性栏"
              onClick={() => setShowProperties(false)}
              className="absolute inset-0 z-20 bg-black/20 min-[1100px]:hidden"
            />
            <PropertiesPanel
              issue={issue}
              className="w-[300px] shrink-0 overflow-y-scroll border-l border-line bg-surface px-4 py-4 [scrollbar-gutter:stable] max-[1099px]:absolute max-[1099px]:inset-y-0 max-[1099px]:right-0 max-[1099px]:z-30 max-[1099px]:shadow-float"
            />
          </>
        ) : null}
      </div>

      <IssueEditDialog issue={issue} open={editOpen} onOpenChange={setEditOpen} />

      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`删除 ${issue.identifier}？`}
        description="会同时删除该问题的运行记录与 worktree，无法撤销。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                void (async () => {
                  try {
                    await call("issues.delete", { issueId: issue.id });
                    setConfirmDelete(false);
                    navActions.reset({ kind: "issues", filter: {} });
                    await queryClient.invalidateQueries({ queryKey: ["issues"] });
                    await queryClient.invalidateQueries({ queryKey: ["stats"] });
                    await queryClient.invalidateQueries({ queryKey: ["tasks"] });
                    await queryClient.invalidateQueries({ queryKey: ["agent"] });
                    toast.success("问题已删除");
                  } catch (error) {
                    toast.error(humanError(error));
                  }
                })();
              }}
            >
              删除问题
            </Button>
          </>
        }
      >
        <p className="text-caption text-ink-2">{issue.title}</p>
      </Dialog>
    </div>
  );
}
