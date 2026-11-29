import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Search, Trash2 } from "lucide-react";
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
import { Input } from "../../components/ui/field.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { ManualPostmortemDialog } from "./manual-postmortem-dialog.tsx";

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

const STATUS_DOT: Record<KnowledgeStatus, string> = {
  draft: "bg-warning",
  approved: "bg-success",
  archived: "bg-ink-3",
};

export function PostmortemsView() {
  const [projectId, setProjectId] = useState("");
  const [status, setStatus] = useState<"all" | KnowledgeStatus>("all");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [consolidating, setConsolidating] = useState(false);
  const [creating, setCreating] = useState(false);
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

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(
      (row) =>
        row.title.toLowerCase().includes(query) ||
        (row.summary ?? "").toLowerCase().includes(query),
    );
  }, [rows, search]);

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
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-3" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索标题或摘要"
              className="w-48 pl-8"
            />
          </div>
          <Button
            variant="ghost"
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
          <Button
            variant="primary"
            size="sm"
            onClick={() => setCreating(true)}
          >
            <Plus className="size-3.5" />
            新增复盘
          </Button>
        </div>
      </header>

      <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-3">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatus(tab.key)}
            className={cn(
              "relative flex h-10 shrink-0 items-center px-2 text-caption transition-colors",
              status === tab.key
                ? "font-medium text-ink"
                : "text-ink-3 hover:text-ink",
            )}
          >
            {tab.label}
            {status === tab.key ? (
              <span className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-accent" />
            ) : null}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-4 pb-6 [scrollbar-gutter:stable]">
        {isLoading ? (
          <div className="flex flex-col gap-1 py-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-14 w-full" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="没有匹配的复盘"
            description="修复完成后会自动生成；也可以点右上角「新增复盘」手动记录。"
          />
        ) : (
          <table className="w-full border-separate border-spacing-0 text-left">
            <thead className="sticky top-0 z-10 bg-canvas">
              <tr className="text-micro text-ink-3">
                <th className="h-9 w-24 border-b border-line font-normal">
                  状态
                </th>
                <th className="h-9 border-b border-line font-normal">标题</th>
                <th className="h-9 w-28 border-b border-line text-right font-normal">
                  更新时间
                </th>
                <th className="h-9 w-28 border-b border-line text-right font-normal">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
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

      <ManualPostmortemDialog
        open={creating}
        onOpenChange={setCreating}
        projects={projects ?? []}
        defaultProjectId={projectId || projects?.[0]?.id || ""}
      />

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
      tabIndex={0}
      onClick={() => navActions.navigate({ kind: "postmortem", id: row.id })}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          navActions.navigate({ kind: "postmortem", id: row.id });
        }
      }}
      className="group cursor-pointer outline-none transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover"
    >
      <td className="border-b border-line-soft py-3 text-caption text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={cn("size-2 rounded-full", STATUS_DOT[row.status])}
          />
          {STATUS_LABEL[row.status]}
        </span>
      </td>
      <td className="max-w-0 border-b border-line-soft py-3 pr-4">
        <span className="block truncate text-body text-ink">{row.title}</span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-caption text-ink-3">
          <span className="shrink-0">
            {row.projectName ?? "未绑定项目"}
          </span>
          {row.kind === "topic" ? (
            <>
              <span className="shrink-0 text-ink-faint">·</span>
              <span className="shrink-0">
                主题记忆 · 来源 {row.sourceIds.length} 篇
              </span>
            </>
          ) : null}
          {row.summary ? (
            <>
              <span className="shrink-0 text-ink-faint">·</span>
              <span className="truncate">{row.summary}</span>
            </>
          ) : null}
        </span>
      </td>
      <td className="border-b border-line-soft py-3 text-right text-caption text-ink-3 tabular">
        {timeAgo(row.updatedAt)}
      </td>
      <td
        className="border-b border-line-soft py-3 pl-2"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={onToggle}
          >
            {row.status === "approved" ? "停用" : "启用"}
          </Button>
          <IconButton
            aria-label="删除复盘"
            title="删除复盘"
            disabled={busy}
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" />
          </IconButton>
        </div>
      </td>
    </tr>
  );
}
