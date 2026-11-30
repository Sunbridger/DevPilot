import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GitMerge } from "lucide-react";
import { toast } from "sonner";
import type { MergeOutcome, TaskDetail } from "../../lib/types.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { useMergeTargets, useProjects } from "../../lib/queries.ts";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Field } from "../../components/ui/field.tsx";
import { Dropdown } from "../../components/ui/dropdown.tsx";
import { Switch } from "../../components/ui/switch.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import {
  mergeBlockedReason,
  mergeDefaults,
  selectableBranches,
} from "./merge-model.ts";

function mergeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const conflict = /CONFLICT:(.*)$/.exec(raw);
  if (conflict) {
    const files = conflict[1]!.split(",").filter(Boolean);
    return [
      "合并有冲突，已自动回滚，分支没有改变。",
      files.length > 0 ? `冲突文件：\n${files.join("\n")}` : "",
      "请在项目仓库手动解决后再试。",
    ]
      .filter(Boolean)
      .join("\n");
  }
  return humanError(error);
}

export function MergeAction({ task }: { task: TaskDetail }) {
  const { data: projects } = useProjects();
  const project = projects?.find((item) => item.id === task.projectId) ?? null;
  const [open, setOpen] = useState(false);

  if (task.status !== "COMPLETED" || !project?.useWorktree) return null;

  if (task.mergedAt) {
    return (
      <div className="flex items-start gap-3 px-4 py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-success-soft">
          <GitMerge className="size-4 text-success-ink" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-caption text-ink-3">代码合并</p>
          <p className="mt-1 text-label font-medium text-ink">已合并到分支</p>
          <p className="mt-0.5 truncate text-caption text-ink-3">
            <span className="font-mono">
              {task.mergedBranch} @{task.mergeCommit?.slice(0, 8)}
            </span>
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex items-start gap-3 px-4 py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-selected">
          <GitMerge className="size-4 text-ink-3" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-caption text-ink-3">代码合并</p>
          <p className="mt-1 text-label font-medium text-ink">合并到分支</p>
          <p className="mt-0.5 text-caption text-ink-3">
            把任务分支合并到本地分支，不会 push
          </p>
        </div>
        <Button variant="secondary" size="xs" onClick={() => setOpen(true)}>
          合并…
        </Button>
      </div>
      <MergeDialog task={task} open={open} onOpenChange={setOpen} />
    </>
  );
}

function MergeDialog({
  task,
  open,
  onOpenChange,
}: {
  task: TaskDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const {
    data: targets,
    isLoading,
    error: targetsError,
    refetch,
  } = useMergeTargets(task.id, open);
  const [targetBranch, setTargetBranch] = useState("");
  const [removeWorktree, setRemoveWorktree] = useState(true);
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!targets) return;
    const defaults = mergeDefaults(targets);
    setTargetBranch(defaults.targetBranch);
    setRemoveWorktree(defaults.removeWorktree);
    setError(null);
  }, [targets]);

  const blocked = targets ? mergeBlockedReason(targets, targetBranch) : null;

  async function submit() {
    if (merging || !targets || blocked) return;
    setMerging(true);
    setError(null);
    try {
      const result = await call<MergeOutcome>("tasks.merge", {
        taskId: task.id,
        targetBranch,
        removeWorktree,
      });
      toast.success(
        `已合并到 ${result.targetBranch} @${result.commit.slice(0, 8)}`,
      );
      if (result.warning) {
        toast.warning(
          result.warning.includes("WORKTREE_REMOVE_FAILED")
            ? "已合并，但 worktree 删除失败，可稍后手动清理"
            : "已合并，但任务分支删除失败",
        );
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["task", task.id] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["issues"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
      ]);
      onOpenChange(false);
    } catch (err) {
      setError(mergeError(err));
    } finally {
      setMerging(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="合并到分支"
      description={`把 ${targets?.taskBranch ?? "任务分支"} 合并到一个本地分支；不会 push。`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            disabled={Boolean(blocked) || merging || !targetBranch}
          >
            {merging ? (
              <Spinner className="size-3.5 text-primary-foreground" />
            ) : null}
            合并
          </Button>
        </>
      }
    >
      {isLoading ? (
        <div className="flex items-center gap-2 py-6 text-caption text-ink-3">
          <Spinner className="size-3.5" /> 读取分支…
        </div>
      ) : targetsError ? (
        <div className="flex items-center justify-between gap-3 py-4 text-caption text-danger-ink">
          <span>无法读取分支：{humanError(targetsError)}</span>
          <Button variant="ghost" onClick={() => void refetch()}>
            重试
          </Button>
        </div>
      ) : !targets ? null : (
        <div className="flex flex-col gap-3">
          <Field label="目标分支">
            <Dropdown
              ariaLabel="目标分支"
              value={targetBranch}
              onChange={setTargetBranch}
              options={selectableBranches(targets).map((branch) => ({
                value: branch,
                label: branch,
              }))}
            />
          </Field>
          <p className="text-caption text-ink-3">
            目标分支当前
            {targets.currentBranch
              ? `在主工作区 checkout（${targets.currentBranch}）`
              : "未被任何工作区 checkout"}
            。
          </p>
          <div className="flex items-center justify-between gap-4 border-t border-line-soft pt-3">
            <span className="text-caption text-ink-2">
              合并成功后删除 worktree 与任务分支
            </span>
            <Switch
              checked={removeWorktree}
              onCheckedChange={setRemoveWorktree}
            />
          </div>
          {blocked ? (
            <p className="text-caption text-warning-ink">{blocked}</p>
          ) : null}
          {error ? (
            <pre className="max-h-40 overflow-auto rounded-md bg-danger-soft px-3 py-2 text-caption whitespace-pre-wrap text-danger-ink">
              {error}
            </pre>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
