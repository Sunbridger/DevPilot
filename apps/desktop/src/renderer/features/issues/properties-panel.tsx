import { Copy, FolderKanban, FolderOpen } from "lucide-react";
import { toast } from "sonner";
import type { IssueDetail } from "../../lib/types.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { useProjectHealth, useProjects } from "../../lib/queries.ts";
import { dateTime } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../components/ui/button.tsx";
import { Card, CardBody, SectionTitle } from "../../components/ui/card.tsx";
import { SeverityIcon } from "../../components/ui/severity-icon.tsx";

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
  const branch = current
    ? useWorktree
      ? `devpilot/${current.id.slice(0, 8)}`
      : (health?.currentBranch ??
        (health?.isGitRepo ? "detached HEAD" : (project?.defaultBranch ?? "—")))
    : "—";

  return (
    <aside className={cn("flex flex-col gap-3", className)}>
      <Card>
        <CardBody className="flex flex-col gap-2.5">
          <SectionTitle>属性</SectionTitle>
          <dl className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
            <Property label="严重度">
              <SeverityIcon severity={issue.severity} showLabel />
            </Property>
            <Property label="项目">
              <span className="inline-flex items-center gap-1.5">
                <FolderKanban className="size-3.5 shrink-0 text-ink-3" />
                <span className="truncate">
                  {issue.projectName ?? (
                    <span className="text-warning">未绑定</span>
                  )}
                </span>
              </span>
            </Property>
            <Property label="来源">
              <span className="font-mono">{issue.source}</span>
            </Property>
            <Property label="出现次数">
              <span className="tabular">{issue.occurrenceCount}</span>
            </Property>
            <Property label="创建时间">
              <span>{dateTime(issue.createdAt)}</span>
            </Property>
          </dl>
        </CardBody>
      </Card>

      {current ? (
        <Card>
          <CardBody className="flex flex-col gap-2">
            <SectionTitle>{useWorktree ? "Worktree" : "工作区"}</SectionTitle>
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
                <Copy className="size-3 shrink-0" />
              </button>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="justify-start"
              onClick={() => {
                void call("app.revealWorktree", { taskId: current.id }).catch(
                  (error) => toast.error(humanError(error)),
                );
              }}
            >
              <FolderOpen className="size-3.5" />
              {useWorktree ? "在 Finder 打开 worktree" : "在 Finder 打开项目"}
            </Button>
          </CardBody>
        </Card>
      ) : null}

      {issue.sourceUrl ? (
        <Card>
          <CardBody className="flex flex-col gap-2">
            <SectionTitle>来源链接</SectionTitle>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(issue.sourceUrl!);
                toast.success("已复制来源链接");
              }}
              className="flex items-center gap-1.5 rounded-control border border-line bg-surface px-2 py-1.5 text-left font-mono text-micro text-ink-2 hover:bg-surface-hover"
            >
              <span className="min-w-0 flex-1 truncate">{issue.sourceUrl}</span>
              <Copy className="size-3 shrink-0" />
            </button>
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
    <>
      <dt className="text-micro text-ink-3">{label}</dt>
      <dd className="min-w-0 text-caption text-ink-2">{children}</dd>
    </>
  );
}
