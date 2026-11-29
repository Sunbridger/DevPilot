import { useState } from "react";
import { BookOpen } from "lucide-react";
import { navActions } from "../../app/navigation.ts";
import { usePostmortems, useProjects } from "../../lib/queries.ts";
import { timeAgo } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";
import type { KnowledgeStatus, PostmortemSummary } from "../../lib/types.ts";
import { Dropdown } from "../../components/ui/dropdown.tsx";
import type { DropdownOption } from "../../components/ui/dropdown.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";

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

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 px-4">
        <h1 className="text-title-sm font-semibold text-ink">复盘</h1>
        <span className="rounded-full bg-surface-selected px-1.5 text-micro text-ink-3 tabular">
          {rows.length}
        </span>
        <div className="ml-auto">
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
          <table className="w-full border-collapse text-label">
            <thead>
              <tr className="border-b border-line text-left text-caption text-ink-3">
                <th className="py-2 pr-3 font-normal">标题</th>
                <th className="w-32 py-2 pr-3 font-normal">项目</th>
                <th className="w-24 py-2 pr-3 font-normal">状态</th>
                <th className="w-32 py-2 text-right font-normal">更新时间</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <PostmortemRow key={row.id} row={row} />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function PostmortemRow({ row }: { row: PostmortemSummary }) {
  return (
    <tr
      className="cursor-default border-b border-line-soft hover:bg-surface-hover"
      onClick={() => navActions.navigate({ kind: "postmortem", id: row.id })}
    >
      <td className="py-2.5 pr-3">
        <button
          type="button"
          className="block max-w-full truncate text-left font-medium text-ink hover:text-accent"
          onClick={(event) => {
            event.stopPropagation();
            navActions.navigate({ kind: "postmortem", id: row.id });
          }}
        >
          {row.title}
        </button>
        {row.summary ? (
          <p className="truncate text-caption text-ink-3">{row.summary}</p>
        ) : null}
      </td>
      <td className="py-2.5 pr-3 text-caption text-ink-2">
        {row.projectName ?? "—"}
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
      <td className="py-2.5 text-right text-caption text-ink-3">
        {timeAgo(row.updatedAt)}
      </td>
    </tr>
  );
}
