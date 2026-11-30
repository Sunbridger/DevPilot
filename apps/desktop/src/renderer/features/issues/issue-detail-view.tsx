import { useEffect, useState } from "react";
import {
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
import { useIssue, useTask } from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { STAGE_LABEL } from "../../lib/labels.ts";
import { timeAgo } from "../../lib/format.ts";
import type { IssueStage } from "@devpilot/shared";
import type { TaskStatus } from "../../lib/types.ts";
import { humanError } from "../../lib/errors.ts";
import { isRunningTaskStatus } from "../../lib/issue-status.ts";
import { StatusIcon } from "../../components/ui/status-icon.tsx";
import { Button } from "../../components/ui/button.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Menu, MenuItem, MenuSeparator } from "../../components/ui/menu.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";
import { Tooltip } from "../../components/ui/tooltip.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { useIssueActions } from "./actions.ts";
import { PropertiesPanel } from "./properties-panel.tsx";
import { IssueEditDialog } from "./issue-edit-dialog.tsx";
import { RunSteps } from "../runs/run-steps.tsx";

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

  const activeTask =
    issue?.tasks.find((task) => ACTIVE.has(task.status)) ?? null;
  const { data: activeTaskDetail } = useTask(activeTask?.id ?? null);
  useEffect(() => {
    setPlanDraft("");
  }, [activeTask?.id]);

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
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-line bg-surface px-6 pt-4 pb-4">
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
            ) : !completed && !terminal ? (
              <Button
                variant="primary"
                size="sm"
                disabled={!issue.projectId}
                title={issue.projectId ? undefined : "请先在「编辑问题」里绑定项目"}
                onClick={() => void actions.start(issue)}
              >
                <Play className="size-3.5" />
                开始修复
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

        <h1 className="mt-3 max-w-[960px] text-display font-medium tracking-[-0.01em] text-ink">
          {issue.title}
        </h1>

        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-3">
          <span className="font-mono">{issue.identifier}</span>
          <span className="text-ink-faint">·</span>
          <span
            className={issue.projectName ? "truncate" : "truncate text-warning-ink"}
          >
            {issue.projectName ?? "未绑定项目"}
          </span>
          <span className="text-ink-faint">·</span>
          <span>最近出现 {timeAgo(issue.lastSeenAt)}</span>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-scroll bg-canvas [scrollbar-gutter:stable]">
          <div className="mx-auto w-full max-w-[960px] px-6 py-6">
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
