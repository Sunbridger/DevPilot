export interface BaselineInput {
  useWorktree: boolean;
  releaseVersion: string | null;
  baseCommit: string | null;
  defaultBranch: string | null;
  currentBranch: string | null;
  headCommit: string | null;
}

/** 已合并的任务不再展示旧的分支/worktree 入口。 */
export function mergedLabel(task: {
  mergedAt: number | null;
  mergedBranch: string | null;
  mergeCommit: string | null;
}): string | null {
  if (!task.mergedAt) return null;
  return `已合并到 ${task.mergedBranch ?? "?"} @${(task.mergeCommit ?? "").slice(0, 8)}`;
}

/**
 * 属性栏「基线」的展示：
 * worktree 任务显示创建时的基线（release 或默认分支）+ commit；
 * 直接模式显示项目当前分支 + HEAD。
 */
export function baselineLabel(input: BaselineInput): string {
  if (input.useWorktree) {
    const label = input.releaseVersion
      ? "release"
      : (input.defaultBranch ?? "默认分支");
    return input.baseCommit
      ? `${label} @${input.baseCommit.slice(0, 8)}`
      : label;
  }
  const branch = input.currentBranch ?? "detached HEAD";
  return input.headCommit
    ? `${branch} @${input.headCommit.slice(0, 8)}`
    : branch;
}
