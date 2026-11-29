import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { navActions } from "../../app/navigation.ts";
import { usePostmortems, useProjects } from "../../lib/queries.ts";
import { timeAgo } from "../../lib/format.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { cn } from "../../lib/utils.ts";
import type { KnowledgeStatus, PostmortemSummary } from "../../lib/types.ts";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Dropdown } from "../../components/ui/dropdown.tsx";
import type { DropdownOption } from "../../components/ui/dropdown.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

const STATUS_TABS: Array<{ key: "all" | KnowledgeStatus; label: string }> = [
  { key: "all", label: "全部" },
  { key: "approved", label: "已启用" },
  { key: "draft", label: "草稿" },
  { key: "archived", label: "已停用" },
];

const STATUS_LABEL: Record<KnowledgeStatus, string> = {
  draft: "草稿",
  approved: "已启用",
  archived: "已停用",
};

const STATUS_CLASS: Record<KnowledgeStatus, string> = {
  draft: "border-warning/25 bg-warning-soft text-warning",
  approved: "border-success/25 bg-success-soft text-success",
  archived: "border-line bg-canvas text-ink-3",
};

export function PostmortemsView() {
  const [projectId, setProjectId] = useState("");
  const [status, setStatus] = useState<"all" | KnowledgeStatus>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [consolidating, setConsolidating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PostmortemSummary | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const queryClient = useQueryClient();
  const { data: projects } = useProjects();
  const { data, isLoading } = usePostmortems(
    projectId || null,
    status === "all" ? null : status,
  );
  const rows = data ?? [];

  const projectOptions: DropdownOption[] = [
    { value: "", label: "全部项目" },
    ...(projects ?? []).map((project) => ({
      value: project.id,
      label: project.name,
    })),
  ];

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["postmortems"] });
    await queryClient.invalidateQueries({ queryKey: ["postmortem"] });
  }

  async function toggleStatus(row: PostmortemSummary) {
    if (busyId) return;
    setBusyId(row.id);
    try {
      await call("knowledge.setStatus", {
        id: row.id,
        status: row.status === "approved" ? "archived" : "approved",
      });
      await refresh();
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setBusyId(null);
    }
  }

  async function consolidate() {
    if (!projectId || consolidating) return;
    setConsolidating(true);
    try {
      await call("knowledge.consolidate", { projectId });
      await refresh();
      toast.success("已开始整理项目记忆");
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setConsolidating(false);
    }
  }

  async function remove() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await call("knowledge.delete", { id: deleteTarget.id });
      await refresh();
      toast.success("复盘已删除");
      setDeleteTarget(null);
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 px-4">
        <h1 className="text-title-sm font-semibold text-ink">复盘</h1>
        <span className="rounded-full bg-surface-selected px-1.5 text-micro text-ink-3 tabular">
          {rows.length}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={!projectId || consolidating}
            onClick={() => void consolidate()}
            title={projectId ? "把重复的原始复盘合并成主题记忆" : "先选择一个项目"}
          >
            {consolidating ? <Spinner /> : null}
            整理项目记忆
          </Button>
          <Dropdown
            ariaLabel="按项目筛选"
            value={projectId}
            onChange={setProjectId}
            options={projectOptions}
            className="w-40"
          />
        </div>
      </header>

      <div className="flex shrink-0 items-center gap-1 px-4 pb-3">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={status === tab.key}
            onClick={() => setStatus(tab.key)}
            className={cn(
              "rounded-md px-2.5 py-1 text-caption transition-colors",
              status === tab.key
                ? "bg-accent-soft font-medium text-accent"
                : "text-ink-3 hover:bg-surface-hover hover:text-ink",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 [scrollbar-gutter:stable]">
        {isLoading ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="size-6" />}
            title="还没有复盘"
            description="修复完成后会自动生成复盘草稿；确认启用后，后续规划会参考这些经验。"
          />
        ) : (
          <table className="w-full max-w-[1120px] table-fixed border-collapse text-label">
            <colgroup>
              <col />
              <col className="w-[180px]" />
              <col className="w-[100px]" />
              <col className="w-[120px]" />
              <col className="w-[120px]" />
            </colgroup>
            <thead>
              <tr className="border-b border-line text-left text-caption text-ink-3">
                <th className="py-2 pr-3 font-normal">标题</th>
                <th className="py-2 pr-3 font-normal">项目</th>
                <th className="py-2 pr-3 font-normal">状态</th>
                <th className="py-2 pr-3 text-right font-normal">更新时间</th>
                <th className="py-2 text-right font-normal">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <PostmortemRow
                  key={row.id}
                  row={row}
                  busy={busyId === row.id}
                  onToggle={() => void toggleStatus(row)}
                  onDelete={() => setDeleteTarget(row)}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="删除复盘"
        description="删除后无法恢复，也不会再参与规划注入。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              disabled={deleting}
              onClick={() => void remove()}
            >
              {deleting ? <Spinner /> : null}
              删除
            </Button>
          </>
        }
      >
        <p className="text-label text-ink-2">{deleteTarget?.title}</p>
      </Dialog>
    </section>
  );
}

function PostmortemRow({
  row,
  busy,
  onToggle,
  onDelete,
}: {
  row: PostmortemSummary;
  busy: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  return (
    <tr
      className="cursor-default border-b border-line-soft hover:bg-surface-hover"
      onClick={() => navActions.navigate({ kind: "postmortem", id: row.id })}
    >
      <td className="min-w-0 py-2.5 pr-3">
        <div className="flex items-center gap-1.5">
          <span className="shrink-0 rounded border border-line px-1 text-micro text-ink-3">
            {row.kind === "topic" ? "主题" : "复盘"}
          </span>
          <button
            type="button"
            className="block min-w-0 truncate text-left font-medium text-ink hover:text-accent"
            onClick={(event) => {
              event.stopPropagation();
              navActions.navigate({ kind: "postmortem", id: row.id });
            }}
          >
            {row.title}
          </button>
        </div>
        {row.summary ? (
          <p className="truncate text-caption text-ink-3">
            {row.summary}
            {row.kind === "topic" && row.sourceIds.length > 0
              ? ` · 来源 ${row.sourceIds.length} 篇`
              : ""}
          </p>
        ) : null}
      </td>
      <td className="py-2.5 pr-3 text-caption text-ink-2">
        <span className="block truncate">{row.projectName ?? "—"}</span>
      </td>
      <td className="py-2.5 pr-3">
        <span
          className={cn(
            "inline-flex rounded-full border px-1.5 py-0.5 text-micro",
            STATUS_CLASS[row.status],
          )}
        >
          {STATUS_LABEL[row.status]}
        </span>
      </td>
      <td className="py-2.5 pr-3 text-right text-caption text-ink-3">
        {timeAgo(row.updatedAt)}
      </td>
      <td className="py-2.5">
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onToggle();
            }}
          >
            {row.status === "approved" ? "停用" : "启用"}
          </Button>
          <IconButton
            aria-label="删除复盘"
            title="删除复盘"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 className="size-3.5" />
          </IconButton>
        </div>
      </td>
    </tr>
  );
}
