import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FolderKanban, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import type { IssueFilter } from "../../app/navigation.ts";
import {
  ISSUE_TABS,
  navActions,
  sameStatusFilter,
  storeIssueTab,
} from "../../app/navigation.ts";
import { useIssues, useProjects, useStats } from "../../lib/queries.ts";
import type { IssueStats } from "../../lib/types.ts";
import { humanError } from "../../lib/errors.ts";
import { call } from "../../lib/bridge.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../components/ui/button.tsx";
import { Dropdown } from "../../components/ui/dropdown.tsx";
import type { DropdownOption } from "../../components/ui/dropdown.tsx";
import { Input } from "../../components/ui/field.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Tooltip } from "../../components/ui/tooltip.tsx";
import { StatusIcon } from "../../components/ui/status-icon.tsx";
import { SEVERITY_FILTER_OPTIONS } from "./severity-options.tsx";
import { IssueList } from "./issue-list.tsx";

function viewCount(key: string, stats: IssueStats | undefined): number {
  if (!stats) return 0;
  switch (key) {
    case "all":
      return stats.total;
    case "pending":
      return stats.pendingReview;
    case "running":
      return stats.running;
    case "todo":
      return stats.todo;
    case "completed":
      return stats.completed;
    case "failed":
      return stats.failed;
    default:
      return 0;
  }
}

export function IssuesView({
  filter,
  onChange,
}: {
  filter: IssueFilter;
  onChange: (filter: IssueFilter) => void;
}) {
  const { data: issues, isLoading, error } = useIssues(filter);
  const { data: projects } = useProjects();
  const { data: stats } = useStats();
  const [search, setSearch] = useState(filter.q ?? "");
  const [syncing, setSyncing] = useState(false);
  const queryClient = useQueryClient();

  async function syncAll() {
    if (syncing) return;
    const targets = (projects ?? []).filter(
      (project) => project.enabled && project.dataSource?.enabled,
    );
    if (targets.length === 0) {
      toast.info("没有已启用的数据源，可在项目设置里配置。");
      return;
    }

    setSyncing(true);
    let inserted = 0;
    let updated = 0;
    const failed: string[] = [];
    for (const project of targets) {
      try {
        const result = await call<{ inserted: number; updated: number }>(
          "projects.dataSource.syncNow",
          { projectId: project.id },
        );
        inserted += result.inserted;
        updated += result.updated;
      } catch {
        failed.push(project.name);
      }
    }
    setSyncing(false);

    await queryClient.invalidateQueries({ queryKey: ["issues"] });
    await queryClient.invalidateQueries({ queryKey: ["stats"] });
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
    await queryClient.invalidateQueries({ queryKey: ["agent"] });
    if (failed.length > 0) {
      toast.error(`同步失败：${failed.join("、")}`);
    } else {
      toast.success(`同步完成：新增 ${inserted}，更新 ${updated}`);
    }
  }

  useEffect(() => {
    setSearch(filter.q ?? "");
  }, [filter.q]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if ((filter.q ?? "") !== search) {
        onChange({ ...filter, q: search || undefined });
      }
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const title = filter.projectId
    ? (projects?.find((project) => project.id === filter.projectId)?.name ??
      "项目")
    : "问题";
  const severity = filter.severity ?? "";
  const projectOptions: DropdownOption[] = [
    {
      value: "",
      label: "全部项目",
      icon: <FolderKanban className="size-3.5" />,
    },
    ...(projects ?? []).map((project) => ({
      value: project.id,
      label: project.name,
      icon: <FolderKanban className="size-3.5" />,
    })),
  ];

  return (
    <section className="relative flex min-h-0 flex-1 flex-col">
      <header className="flex h-13 shrink-0 items-center gap-2 px-6">
        <h1 className="text-title font-medium text-ink">{title}</h1>
        <div className="ml-auto flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-3" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索标识或标题"
              className="w-60 pl-8"
            />
          </div>
          <Tooltip content="同步所有已启用项目的数据源" side="bottom">
            <IconButton
              aria-label="同步数据源"
              disabled={syncing}
              onClick={() => void syncAll()}
            >
              <RefreshCw className={cn("size-4", syncing && "animate-spin")} />
            </IconButton>
          </Tooltip>
        </div>
      </header>

      <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-3">
        {ISSUE_TABS.map((view) => {
          const active = sameStatusFilter(filter, view.filter);
          return (
            <button
              key={view.key}
              type="button"
              onClick={() => {
                storeIssueTab(view.key);
                onChange({
                  ...filter,
                  stage: view.filter.stage,
                  statuses: view.filter.statuses,
                });
              }}
              className={cn(
                "relative flex h-10 shrink-0 items-center gap-1.5 px-2 text-caption transition-colors",
                active
                  ? "font-medium text-ink"
                  : "text-ink-3 hover:text-ink",
              )}
            >
              {view.stage ? <StatusIcon stage={view.stage} size={13} /> : null}
              {view.label}
              <span className="text-micro text-ink-3 tabular">
                {viewCount(view.key, stats)}
              </span>
              {active ? (
                <span className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-accent" />
              ) : null}
            </button>
          );
        })}
        <div className="ml-auto flex shrink-0 items-center gap-2 pl-3">
          <Dropdown
            ariaLabel="按项目筛选"
            value={filter.projectId ?? ""}
            onChange={(next) =>
              onChange({ ...filter, projectId: next || undefined })
            }
            options={projectOptions}
            className="w-36"
          />
          <Dropdown
            ariaLabel="按严重度筛选"
            value={severity}
            onChange={(next) =>
              onChange({ ...filter, severity: next || undefined })
            }
            options={SEVERITY_FILTER_OPTIONS}
            className="w-32"
          />
        </div>
      </div>

      {error ? (
        <EmptyState
          title="加载问题失败"
          description={humanError(error)}
          action={
            <Button onClick={() => navActions.replace({ kind: "issues", filter })}>
              重试
            </Button>
          }
        />
      ) : (
        <IssueList issues={issues ?? []} loading={isLoading} />
      )}

      {isLoading ? (
        <div className="pointer-events-none absolute top-3 right-3">
          <Spinner />
        </div>
      ) : null}
    </section>
  );
}
