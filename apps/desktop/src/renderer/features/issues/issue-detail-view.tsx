import { useState } from "react";
import {
  ChevronRight,
  MoreHorizontal,
  PanelRight,
  Pencil,
  Play,
  Square,
  Trash2,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { navActions } from "../../app/navigation.ts";
import { useIssue } from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { STAGE_LABEL } from "../../lib/labels.ts";
import { humanError } from "../../lib/errors.ts";
import { StatusIcon } from "../../components/ui/status-icon.tsx";
import { SeverityIcon } from "../../components/ui/severity-icon.tsx";
import { dateTime } from "../../lib/format.ts";
import { Badge } from "../../components/ui/badge.tsx";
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

  const activeTask = issue.tasks.find((task) => ACTIVE.has(task.status)) ?? null;
  // 一个问题成功修复过一次就不再提供「重新修复」。
  const completed = issue.tasks.some((task) => task.status === "COMPLETED");
  const terminal = issue.latestTaskStatus
    ? ["COMPLETED", "FAILED", "CANCELLED"].includes(issue.latestTaskStatus)
    : false;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-line bg-surface px-5 pt-4 pb-4">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 text-micro text-ink-3">
              <span className="truncate">{issue.projectName ?? "未绑定项目"}</span>
              <ChevronRight className="size-3 shrink-0" />
              <span className="font-mono">{issue.identifier}</span>
              <span className="mx-1 h-3 w-px bg-line" />
              <StatusIcon stage={issue.stage} size={13} />
              <span>{STAGE_LABEL[issue.stage]}</span>
              {issue.latestTaskStatus === "CANCELLED" ? (
                <Badge>上次已取消</Badge>
              ) : null}
            </div>

            <h1 className="mt-2 max-w-[900px] text-display font-semibold tracking-[-0.01em] text-ink">
              {issue.title}
            </h1>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-ink-3">
              <span className="inline-flex items-center gap-1">
                <SeverityIcon severity={issue.severity} />
                {SEVERITY_LABEL[issue.severity] ?? issue.severity}
              </span>
              <span>
                来源 <span className="font-mono text-ink-2">{issue.source}</span>
              </span>
              <span>出现 {issue.occurrenceCount} 次</span>
              <span>
                创建 <span className="text-ink-2">{dateTime(issue.createdAt)}</span>
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
            {activeTask ? (
              <>
                {activeTask.status === "PLAN_REVIEW" ? (
                  <Badge tone="warning">待审批</Badge>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void actions.cancel(activeTask.id, issue.id)}
                  disabled={activeTask.cancelRequested}
                >
                  <Square className="size-3" />
                  取消
                </Button>
              </>
            ) : completed ? null : (
              <Button
                variant="primary"
                size="sm"
                onClick={() => void actions.start(issue)}
              >
                <Play className="size-3" />
                {terminal ? "重新修复" : "开始修复"}
              </Button>
            )}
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
              {issue.tasks.length === 0 ? (
                <>
                  <MenuSeparator />
                  <MenuItem danger onClick={() => setConfirmDelete(true)}>
                    <span className="inline-flex items-center gap-2">
                      <Trash2 className="size-3.5" /> 删除问题
                    </span>
                  </MenuItem>
                </>
              ) : null}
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
      </header>

      <div className="relative flex min-h-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto bg-canvas">
          <div className="mx-auto w-full max-w-[980px] px-6 py-6">
            <RunSteps issue={issue} taskId={taskId} />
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
              className="w-[300px] shrink-0 overflow-y-auto border-l border-line bg-surface px-4 py-4 max-[1099px]:absolute max-[1099px]:inset-y-0 max-[1099px]:right-0 max-[1099px]:z-30 max-[1099px]:shadow-float"
            />
          </>
        ) : null}
      </div>

      <IssueEditDialog issue={issue} open={editOpen} onOpenChange={setEditOpen} />

      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`删除 ${issue.identifier}？`}
        description="删除后无法恢复。已有运行记录的问题不能删除。"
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
