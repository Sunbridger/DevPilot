import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import type { IssueSummary, Severity } from "../../lib/types.ts";
import { navActions } from "../../app/navigation.ts";
import {
  hasActiveTask,
  isIssueCancelled,
  issueStatusLabel,
  issueStatusStage,
} from "../../lib/issue-status.ts";
import { timeAgo } from "../../lib/format.ts";
import { autofixBlockLabel } from "../../lib/labels.ts";
import { useProjects } from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { StatusIcon } from "../../components/ui/status-icon.tsx";
import { SeverityIcon } from "../../components/ui/severity-icon.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Menu, MenuItem, MenuSeparator } from "../../components/ui/menu.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Button } from "../../components/ui/button.tsx";
import { useIssueActions } from "./actions.ts";
import { IssueEditDialog } from "./issue-edit-dialog.tsx";

type SortKey = "severity" | "lastSeenAt";

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

export function IssueList({
  issues,
  loading,
}: {
  issues: IssueSummary[];
  loading?: boolean;
}) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const [editTarget, setEditTarget] = useState<IssueSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<IssueSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const actions = useIssueActions();
  const { data: projects } = useProjects();
  // 关闭自动修复后不再展示历史阻断标记，避免看起来像功能仍在运行
  const autofixProjectIds = useMemo(
    () =>
      new Set(
        (projects ?? []).filter((project) => project.autoFix).map((project) => project.id),
      ),
    [projects],
  );

  const sorted = useMemo(() => {
    if (!sort) return issues;
    return [...issues].sort((a, b) => {
      const value =
        sort.key === "severity"
          ? SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
          : a.lastSeenAt - b.lastSeenAt;
      return value * sort.dir;
    });
  }, [issues, sort]);

  function toggle(key: SortKey) {
    setSort((current) =>
      current?.key === key
        ? { key, dir: current.dir === 1 ? -1 : 1 }
        : { key, dir: key === "lastSeenAt" ? -1 : 1 },
    );
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await call("issues.delete", { issueId: deleteTarget.id });
      toast.success("问题已删除");
      setDeleteTarget(null);
      actions.refresh();
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-1 px-4 py-2">
        {Array.from({ length: 8 }).map((_, index) => (
          <Skeleton key={index} className="h-14 w-full" />
        ))}
      </div>
    );
  }

  if (issues.length === 0) {
    return (
      <EmptyState
        title="没有匹配的问题"
        description="调整筛选条件；问题由数据源自动同步，可在「设置 → 数据源」中配置。"
      />
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-6">
      <table className="w-full border-separate border-spacing-0 text-left">
        <thead className="sticky top-0 z-10 bg-canvas">
          <tr className="text-micro text-ink-3">
            <th className="h-9 w-24 border-b border-line font-normal">状态</th>
            <th className="h-9 border-b border-line font-normal">标题</th>
            <th className="h-9 w-20 border-b border-line font-normal">
              <SortButton
                label="严重度"
                active={sort?.key === "severity"}
                dir={sort?.key === "severity" ? sort.dir : undefined}
                onClick={() => toggle("severity")}
              />
            </th>
            <th className="h-9 w-28 border-b border-line text-right font-normal">
              <SortButton
                label="最近出现"
                align="right"
                active={sort?.key === "lastSeenAt"}
                dir={sort?.key === "lastSeenAt" ? sort.dir : undefined}
                onClick={() => toggle("lastSeenAt")}
              />
            </th>
            <th className="h-9 w-10 border-b border-line font-normal">
              <span className="sr-only">操作</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((issue) => (
            <tr
              key={issue.id}
              tabIndex={0}
              onClick={() =>
                navActions.navigate({
                  kind: "issue",
                  id: issue.id,
                })
              }
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  navActions.navigate({ kind: "issue", id: issue.id });
                }
              }}
              className="group cursor-pointer transition-colors outline-none hover:bg-surface-hover focus-visible:bg-surface-hover"
            >
              <td className="border-b border-line-soft py-3 text-caption text-ink-2">
                <span className="inline-flex items-center gap-1.5">
                  <StatusIcon
                    stage={issueStatusStage(issue)}
                    cancelled={isIssueCancelled(issue)}
                    size={14}
                  />
                  {issueStatusLabel(issue)}
                </span>
              </td>
              <td className="max-w-0 border-b border-line-soft py-3 pr-4">
                <span className="block truncate text-body text-ink">
                  {issue.title}
                </span>
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-caption text-ink-3">
                  <span className="shrink-0 font-mono text-micro">
                    {issue.identifier}
                  </span>
                  <span className="shrink-0 text-ink-faint">·</span>
                  <span
                    className={
                      issue.projectName ? "truncate" : "shrink-0 text-warning"
                    }
                  >
                    {issue.projectName ?? "未绑定"}
                  </span>
                  {issue.autofixBlocked &&
                  issue.projectId &&
                  autofixProjectIds.has(issue.projectId) ? (
                    <>
                      <span className="shrink-0 text-ink-faint">·</span>
                      <span
                        className="shrink-0 rounded border border-line px-1 text-micro text-ink-3"
                        title={`未自动修复：${autofixBlockLabel(issue.autofixBlocked)}`}
                      >
                        未自动修复 · {autofixBlockLabel(issue.autofixBlocked)}
                      </span>
                    </>
                  ) : null}
                </span>
              </td>
              <td className="border-b border-line-soft py-3">
                <SeverityIcon severity={issue.severity} showLabel />
              </td>
              <td className="border-b border-line-soft py-3 text-right text-caption text-ink-3 tabular">
                {timeAgo(issue.lastSeenAt)}
              </td>
              <td className="border-b border-line-soft py-3 pl-2">
                <div
                  className="flex justify-end opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                  onClick={(event) => event.stopPropagation()}
                >
                  <Menu
                    align="end"
                    trigger={
                      <IconButton
                        aria-label={`${issue.identifier} 的更多操作`}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <MoreHorizontal className="size-4" />
                      </IconButton>
                    }
                  >
                    <MenuItem onClick={() => setEditTarget(issue)}>
                      <span className="inline-flex items-center gap-2">
                        <Pencil className="size-3.5" /> 编辑问题
                      </span>
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      danger
                      disabled={hasActiveTask(issue)}
                      shortcut={hasActiveTask(issue) ? "运行中" : undefined}
                      onClick={() => setDeleteTarget(issue)}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Trash2 className="size-3.5" /> 删除问题
                      </span>
                    </MenuItem>
                  </Menu>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {editTarget ? (
        <IssueEditDialog
          issue={editTarget}
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
        />
      ) : null}

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={`删除 ${deleteTarget?.identifier ?? "问题"}？`}
        description="会同时删除该问题的运行记录与 worktree，无法撤销；同步来源的问题会在下一轮同步后重新出现。"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
            >
              取消
            </Button>
            <Button
              variant="danger"
              onClick={() => void confirmDelete()}
              disabled={deleting}
            >
              {deleting ? "删除中…" : "删除问题"}
            </Button>
          </>
        }
      >
        <p className="text-caption text-ink-2">{deleteTarget?.title}</p>
      </Dialog>
    </div>
  );
}

function SortButton({
  label,
  active,
  dir,
  align,
  onClick,
}: {
  label: string;
  active?: boolean;
  dir?: 1 | -1;
  align?: "left" | "right";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={`inline-flex items-center gap-1 hover:text-ink ${active ? "text-ink" : ""} ${align === "right" ? "flex-row-reverse" : ""}`}
    >
      {label}
      {active ? (
        dir === 1 ? (
          <ArrowUp className="size-3" />
        ) : (
          <ArrowDown className="size-3" />
        )
      ) : null}
    </button>
  );
}
