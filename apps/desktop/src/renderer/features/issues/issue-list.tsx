import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { IssueSummary, Severity } from "../../lib/types.ts";
import { navActions } from "../../app/navigation.ts";
import {
  isIssueCancelled,
  issueStatusLabel,
  issueStatusStage,
} from "../../lib/issue-status.ts";
import { timeAgo } from "../../lib/format.ts";
import { StatusIcon } from "../../components/ui/status-icon.tsx";
import { SeverityIcon } from "../../components/ui/severity-icon.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";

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

  if (loading) {
    return (
      <div className="flex flex-col gap-1 px-4 py-2">
        {Array.from({ length: 8 }).map((_, index) => (
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </div>
    );
  }

  if (issues.length === 0) {
    return (
      <EmptyState
        title="没有匹配的问题"
        description="调整筛选条件，或新建一个问题。"
      />
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-6">
      <table className="w-full border-separate border-spacing-0 text-left">
        <thead className="sticky top-0 z-10 bg-canvas">
          <tr className="text-micro text-ink-3">
            <th className="h-8 w-24 border-b border-line font-normal">状态</th>
            <th className="h-8 w-20 border-b border-line font-normal">标识</th>
            <th className="h-8 border-b border-line font-normal">标题</th>
            <th className="h-8 w-20 border-b border-line font-normal">
              <SortButton
                label="严重度"
                active={sort?.key === "severity"}
                dir={sort?.key === "severity" ? sort.dir : undefined}
                onClick={() => toggle("severity")}
              />
            </th>
            <th className="h-8 w-32 border-b border-line font-normal">项目</th>
            <th className="h-8 w-16 border-b border-line text-right font-normal">
              出现
            </th>
            <th className="h-8 w-24 border-b border-line text-right font-normal">
              <SortButton
                label="最近出现"
                align="right"
                active={sort?.key === "lastSeenAt"}
                dir={sort?.key === "lastSeenAt" ? sort.dir : undefined}
                onClick={() => toggle("lastSeenAt")}
              />
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((issue) => (
            <tr
              key={issue.id}
              onClick={() =>
                navActions.navigate({
                  kind: "issue",
                  id: issue.id,
                })
              }
              className="cursor-pointer transition-colors hover:bg-surface-hover"
            >
              <td className="border-b border-line-soft py-1.5 text-caption text-ink-2">
                <span className="inline-flex items-center gap-1.5">
                  <StatusIcon
                    stage={issueStatusStage(issue)}
                    cancelled={isIssueCancelled(issue)}
                    size={14}
                  />
                  {issueStatusLabel(issue)}
                </span>
              </td>
              <td className="border-b border-line-soft py-1.5 font-mono text-micro text-ink-3">
                {issue.identifier}
              </td>
              <td className="max-w-0 border-b border-line-soft py-1.5 pr-4">
                <span className="block truncate text-label text-ink">
                  {issue.title}
                </span>
              </td>
              <td className="border-b border-line-soft py-1.5">
                <SeverityIcon severity={issue.severity} />
              </td>
              <td className="border-b border-line-soft py-1.5 text-caption text-ink-2">
                <span className="truncate">
                  {issue.projectName ?? <span className="text-warning">未绑定</span>}
                </span>
              </td>
              <td className="border-b border-line-soft py-1.5 text-right text-caption text-ink-3 tabular">
                {issue.occurrenceCount}
              </td>
              <td className="border-b border-line-soft py-1.5 text-right text-caption text-ink-3 tabular">
                {timeAgo(issue.lastSeenAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
