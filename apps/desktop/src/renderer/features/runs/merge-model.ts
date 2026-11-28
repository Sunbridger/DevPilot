import type { MergeTargets } from "../../lib/types.ts";

export function mergeDefaults(targets: MergeTargets): {
  targetBranch: string;
  removeWorktree: boolean;
} {
  return { targetBranch: targets.defaultBranch, removeWorktree: true };
}

/** 弹窗确认按钮的禁用原因；null 表示可以合并。 */
export function mergeBlockedReason(
  targets: MergeTargets,
  targetBranch: string,
): string | null {
  if (targets.merged) return "该任务已经合并过";
  if (targetBranch === targets.taskBranch) return "目标分支不能是任务自己的分支";
  if (targets.dirty && targetBranch === targets.currentBranch) {
    return "目标分支所在工作区有未提交改动，请先提交或 stash";
  }
  return null;
}
