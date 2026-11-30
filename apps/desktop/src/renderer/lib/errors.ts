const MESSAGES: Array<[string, string]> = [
  ["PROJECT_UNBOUND", "这个问题还没有绑定项目，先在右侧属性里选择项目。"],
  ["PROJECT_NOT_FOUND", "项目不存在或已被移除。"],
  ["PROJECT_DISABLED", "项目已停用，先在设置里启用后再开始修复。"],
  ["PROJECT_LOCKED", "该问题由数据源绑定，不能改绑项目；如需更换，请先解除数据源绑定。"],
  ["WORKSPACE_MISSING", "任务工作区已被清理，无法打开。"],
  ["PROJECT_HAS_ACTIVE_TASKS", "项目还有进行中的修复任务，请先取消或等待结束后再删除。"],
  ["ISSUE_HAS_TASKS", "这个问题已有修复记录，不能删除。"],
  ["ISSUE_HAS_ACTIVE_TASKS", "问题还有运行中的修复任务，请先取消或等待结束后再删除。"],
  ["ISSUE_NOT_FOUND", "问题不存在或已被删除。"],
  ["ALREADY_TERMINAL", "任务已经结束，不能再取消。"],
  ["LEASE_BUSY", "任务正在被运行中的进程占用，请稍后再试。"],
  ["CLI_TOO_OLD", "本机 Claude Code CLI 版本过旧，请升级后再试。"],
  ["WORKTREE_CONFLICT", "工作区目录不完整，请清理后重试。"],
  ["NOT_COMPLETED", "只有已完成的任务才能合并。"],
  ["NO_WORKTREE", "该项目使用直接模式，代码已在工作区，无需合并。"],
  ["BRANCH_MISSING", "任务分支或目标分支不存在，可能已被删除。"],
  ["SAME_BRANCH", "目标分支不能是任务自己的分支。"],
  ["DIRTY_TREE", "目标分支所在工作区有未提交改动，请先提交或 stash。"],
  ["WORKTREE_DIRTY", "任务 worktree 的改动无法提交，请检查后重试。"],
  ["TASK_NOT_FOUND", "任务不存在或已被删除。"],
  ["BRANCH_CHECKED_OUT", "目标分支正被另一个工作区占用。"],
  ["CONFLICT", "合并有冲突，已自动回滚；请手动解决后再试。"],
  ["ALREADY_MERGED", "该任务已经合并过。"],
  ["MERGE_FAILED", "合并失败，分支没有改变。"],
  ["BRIDGE_MISSING", "桌面桥接未就绪，请重启应用。"],
];

export function humanError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  for (const [code, message] of MESSAGES) {
    if (raw.includes(code)) return message;
  }
  return raw.replace(/^Error:\s*/, "");
}
