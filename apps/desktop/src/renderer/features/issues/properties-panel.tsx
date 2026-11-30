import { Copy, FolderKanban, FolderOpen } from "lucide-react";
import { toast } from "sonner";
import type { IssueDetail } from "../../lib/types.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { useProjectHealth, useProjects } from "../../lib/queries.ts";
import { SOURCE_LABEL } from "../../lib/labels.ts";
import { baselineLabel, mergedLabel } from "../../lib/baseline.ts";
import { cn } from "../../lib/utils.ts";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Tooltip } from "../../components/ui/tooltip.tsx";
import { Card, CardBody, SectionTitle } from "../../components/ui/card.tsx";

export function PropertiesPanel({
  issue,
  className,
}: {
  issue: IssueDetail;
  className?: string;
}) {
  const { data: projects } = useProjects();
  const current =
    issue.tasks.find((task) => task.status !== "CANCELLED") ??
    issue.tasks[0] ??
    null;
  const project = projects?.find((item) => item.id === issue.projectId) ?? null;
  const useWorktree = project?.useWorktree ?? false;
  // 直接修改模式需要知道项目当前所在分支；Worktree 模式用任务分支。
  const { data: health } = useProjectHealth(
    useWorktree ? null : (project?.id ?? null),
  );
  const merged = current ? mergedLabel(current) : null;
  const branch = current
    ? useWorktree
      ? `devpilot/${current.id.slice(0, 8)}`
      : (health?.currentBranch ??
        (health?.isGitRepo ? "detached HEAD" : (project?.defaultBranch ?? "—")))
    : "—";

  return (
    <aside className={cn("flex flex-col gap-3", className)}>
      <Card>
        <CardBody className="flex flex-col gap-3">
          <SectionTitle>详情</SectionTitle>
          <dl className="flex flex-col gap-2.5">
            <Property label="项目">
              <span className="inline-flex items-center gap-2">
                <FolderKanban className="size-3.5 shrink-0 text-ink-3" />
                <span className="truncate">
                  {issue.projectName ?? (
                    <span className="text-warning-ink">未绑定</span>
                  )}
                </span>
              </span>
            </Property>
            <Property label="来源">
              {SOURCE_LABEL[issue.source] ?? issue.source}
            </Property>
            {issue.sourceProjectSlug ? (
              <Property label="来源项目">
                <span className="truncate font-mono">
                  {issue.sourceProjectSlug}
                </span>
              </Property>
            ) : null}
          </dl>

          {issue.sourceUrl ? (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(issue.sourceUrl!);
                toast.success("已复制来源链接");
              }}
              className="flex items-center gap-2 border-t border-line-soft pt-3 text-left font-mono text-caption text-ink-2 hover:text-ink"
              title="复制来源链接"
            >
              <span className="min-w-0 flex-1 truncate">{issue.sourceUrl}</span>
              <Copy className="size-3.5 shrink-0" />
            </button>
          ) : null}
        </CardBody>
      </Card>

      {current ? (
        <Card>
          <CardBody className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <SectionTitle>{useWorktree ? "Worktree" : "工作区"}</SectionTitle>
              {merged ? null : (
                <Tooltip
                  content={useWorktree ? "在 Finder 打开 worktree" : "在 Finder 打开项目"}
                  side="left"
                >
                  <IconButton
                    aria-label={useWorktree ? "在 Finder 打开 worktree" : "在 Finder 打开项目"}
                    onClick={() => {
                      void call("app.revealWorktree", { taskId: current.id }).catch(
                        (error) => toast.error(humanError(error)),
                      );
                    }}
                  >
                    <FolderOpen className="size-3.5" />
                  </IconButton>
                </Tooltip>
              )}
            </div>
            {merged ? (
              <div className="flex items-center justify-between gap-2 text-caption">
                <span className="shrink-0 text-ink-3">状态</span>
                <span className="min-w-0 truncate font-mono text-success-ink">
                  {merged}
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-caption">
                <span className="shrink-0 text-ink-3">分支</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(branch);
                    toast.success("已复制分支名");
                  }}
                  className="flex min-w-0 items-center gap-1 font-mono text-ink-2 hover:text-ink"
                  title="复制分支名"
                >
                  <span className="truncate">{branch}</span>
                  <Copy className="size-3.5 shrink-0" />
                </button>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-caption">
              <span className="shrink-0 text-ink-3">基线</span>
              <span
                className="min-w-0 truncate font-mono text-ink-2"
                title={
                  useWorktree
                    ? `${issue.releaseVersion ?? project?.defaultBranch ?? ""} ${current.baseCommit ?? ""}`.trim()
                    : (health?.headCommit ?? "")
                }
              >
                {baselineLabel({
                  useWorktree,
                  releaseVersion: issue.releaseVersion,
                  baseCommit: current.baseCommit,
                  defaultBranch: project?.defaultBranch ?? null,
                  currentBranch: health?.currentBranch ?? null,
                  headCommit: health?.headCommit ?? null,
                })}
              </span>
            </div>

          </CardBody>
        </Card>
      ) : null}

    </aside>
  );
}

function Property({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline gap-3">
      <dt className="w-16 shrink-0 text-caption text-ink-3">{label}</dt>
      <dd className="min-w-0 flex-1 text-caption text-ink-2">{children}</dd>
    </div>
  );
}
