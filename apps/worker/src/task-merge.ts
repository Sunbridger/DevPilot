import type { MergeResult } from "@devpilot/git";

export interface MergeTaskRow {
  id: string;
  issueId: string;
  projectId: string;
  status: string;
  origin: string;
  mergedAt: number | null;
  mergeCommit: string | null;
  mergedBranch: string | null;
}

export interface MergeProjectRow {
  path: string;
  useWorktree: boolean;
  defaultBranch: string;
}

export interface MergeGitPort {
  listBranches(repoPath: string): Promise<string[]>;
  currentBranch(repoPath: string): Promise<string | null>;
  isDirty(repoPath: string): Promise<boolean>;
  branchExists(repoPath: string, branch: string): Promise<boolean>;
  mergeBranch(input: {
    repoPath: string;
    targetBranch: string;
    sourceBranch: string;
    message: string;
    tempRoot: string;
  }): Promise<MergeResult>;
  deleteBranch(repoPath: string, branch: string): Promise<void>;
}

export interface TaskMergeDeps {
  getTask(id: string): MergeTaskRow | null;
  getProject(id: string): MergeProjectRow | null;
  getIssueTitle(issueId: string): string | null;
  git: MergeGitPort;
  setMerge(
    id: string,
    input: { commit: string; branch: string; at: number },
  ): void;
  cleanupWorktree(taskId: string): Promise<void>;
  /** worktree 里是否还有未提交改动 */
  isWorktreeDirty(taskId: string): Promise<boolean>;
  /** 合并前把遗留改动提交到任务分支，避免清理时丢改动 */
  commitWorktree(taskId: string): Promise<string | null>;
  worktreeRoot: string;
  now(): number;
  log(taskId: string, payload: unknown): Promise<void>;
}

export interface MergeTargets {
  taskBranch: string;
  defaultBranch: string;
  currentBranch: string | null;
  dirty: boolean;
  branches: string[];
  merged: { commit: string; branch: string; at: number } | null;
}

export interface MergeOutcome {
  commit: string;
  targetBranch: string;
  removedWorktree: boolean;
  warning: string | null;
}

export function taskBranchOf(taskId: string): string {
  return `devpilot/${taskId.slice(0, 8)}`;
}

const tails = new Map<string, Promise<unknown>>();

/** 同一项目的合并串行执行，避免两个请求同时动同一个分支。 */
export function withProjectLock<T>(
  projectId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = tails.get(projectId) ?? Promise.resolve();
  const next = previous.then(fn, fn);
  tails.set(
    projectId,
    next.catch(() => undefined),
  );
  return next;
}

export async function getMergeTargets(
  deps: TaskMergeDeps,
  taskId: string,
): Promise<MergeTargets> {
  const task = deps.getTask(taskId);
  if (!task) throw new Error("TASK_NOT_FOUND");
  const project = deps.getProject(task.projectId);
  if (!project) throw new Error("PROJECT_NOT_FOUND");

  const [branches, currentBranch, dirty] = await Promise.all([
    deps.git.listBranches(project.path),
    deps.git.currentBranch(project.path),
    deps.git.isDirty(project.path),
  ]);

  return {
    taskBranch: taskBranchOf(task.id),
    defaultBranch: project.defaultBranch,
    currentBranch,
    dirty,
    branches,
    merged:
      task.mergedAt !== null && task.mergeCommit && task.mergedBranch
        ? {
            commit: task.mergeCommit,
            branch: task.mergedBranch,
            at: task.mergedAt,
          }
        : null,
  };
}

export async function mergeTask(
  deps: TaskMergeDeps,
  args: { taskId: string; targetBranch: string; removeWorktree: boolean },
): Promise<MergeOutcome> {
  const task = deps.getTask(args.taskId);
  if (!task) throw new Error("TASK_NOT_FOUND");
  if (task.status !== "COMPLETED") throw new Error("NOT_COMPLETED");
  const project = deps.getProject(task.projectId);
  if (!project) throw new Error("PROJECT_NOT_FOUND");
  if (!project.useWorktree) throw new Error("NO_WORKTREE");

  return withProjectLock(task.projectId, async () => {
    const fresh = deps.getTask(args.taskId)!;
    if (fresh.mergedAt !== null) throw new Error("ALREADY_MERGED");

    if (await deps.isWorktreeDirty(fresh.id)) {
      try {
        await deps.commitWorktree(fresh.id);
      } catch {
        throw new Error("WORKTREE_DIRTY");
      }
    }

    const taskBranch = taskBranchOf(fresh.id);
    if (args.targetBranch === taskBranch) throw new Error("SAME_BRANCH");
    if (!(await deps.git.branchExists(project.path, taskBranch))) {
      throw new Error("BRANCH_MISSING");
    }
    if (!(await deps.git.branchExists(project.path, args.targetBranch))) {
      throw new Error("BRANCH_MISSING");
    }

    const title = deps.getIssueTitle(fresh.issueId)?.trim();
    const result = await deps.git.mergeBranch({
      repoPath: project.path,
      targetBranch: args.targetBranch,
      sourceBranch: taskBranch,
      message: title
        ? `merge: ${title} (${fresh.id.slice(0, 8)})`
        : `merge: ${taskBranch}`,
      tempRoot: deps.worktreeRoot,
    });
    if (!result.ok) {
      throw new Error(
        result.code === "CONFLICT"
          ? `CONFLICT:${(result.files ?? []).join(",")}`
          : result.code,
      );
    }

    deps.setMerge(fresh.id, {
      commit: result.commit,
      branch: args.targetBranch,
      at: deps.now(),
    });
    try {
      await deps.log(fresh.id, {
        targetBranch: args.targetBranch,
        commit: result.commit,
        removedWorktree: args.removeWorktree,
      });
    } catch {
      /* 日志失败不能让已完成的合并看起来失败 */
    }

    const warnings: string[] = [];
    let removedWorktree = false;
    if (args.removeWorktree) {
      try {
        await deps.cleanupWorktree(fresh.id);
        removedWorktree = true;
      } catch {
        warnings.push("WORKTREE_REMOVE_FAILED");
      }
      try {
        await deps.git.deleteBranch(project.path, taskBranch);
      } catch {
        warnings.push("BRANCH_DELETE_FAILED");
      }
    }

    return {
      commit: result.commit,
      targetBranch: args.targetBranch,
      removedWorktree,
      warning: warnings.length > 0 ? warnings.join(";") : null,
    };
  });
}
