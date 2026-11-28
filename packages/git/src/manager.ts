import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { gitExec } from "./exec.ts";
import { BaseRefError, WorktreeConflictError } from "./errors.ts";

export type StepInspection =
  | { state: "absent" }
  | { state: "complete"; output: { branch: string; head: string } }
  | { state: "partial"; detail: string };

export interface WorktreeInfo {
  path: string;
  branch: string;
  baseCommit: string;
}

export interface CreateWorktreeInput {
  repoPath: string;
  destPath: string;
  branch: string;
  baseRef: string;
}

export async function inspectWorktree(path: string): Promise<StepInspection> {
  if (!existsSync(path)) return { state: "absent" };
  try {
    const head = await gitExec(path, ["rev-parse", "HEAD"]);
    const branch = await gitExec(path, ["rev-parse", "--abbrev-ref", "HEAD"]);
    return { state: "complete", output: { branch, head } };
  } catch {
    return { state: "partial", detail: "directory exists but is not a git worktree" };
  }
}

/**
 * 依次尝试 origin/<branch> 与本地 <branch>；全失败才是硬错误。
 * 不退化到 HEAD：分支名写错时静默从 HEAD 拉出 worktree，会让用户以为修的是 develop。
 */
export async function resolveBaseCommit(
  repoPath: string,
  baseRef: string,
): Promise<string> {
  const candidates = [baseRef, baseRef.replace(/^origin\//, "")];
  for (const ref of candidates) {
    try {
      return await gitExec(repoPath, ["rev-parse", "--verify", `${ref}^{commit}`]);
    } catch {
      /* try next */
    }
  }
  throw new BaseRefError(baseRef);
}

type GitExec = (cwd: string, args: string[]) => Promise<string>;

/** 仓库里是否已有该 commit；返回完整 SHA 或 null。 */
export async function resolveCommit(
  repoPath: string,
  rev: string,
  exec: GitExec = gitExec,
): Promise<string | null> {
  try {
    return await exec(repoPath, ["rev-parse", "--verify", `${rev}^{commit}`]);
  } catch {
    return null;
  }
}

/** 按 SHA 从 origin 拉一次（服务端需允许按 SHA fetch），成功后再验证。 */
export async function fetchCommit(
  repoPath: string,
  sha: string,
  exec: GitExec = gitExec,
): Promise<boolean> {
  try {
    await exec(repoPath, ["fetch", "--no-tags", "origin", sha]);
  } catch {
    return false;
  }
  return (await resolveCommit(repoPath, sha, exec)) !== null;
}

export async function createWorktree(
  input: CreateWorktreeInput,
): Promise<WorktreeInfo> {
  const existing = await inspectWorktree(input.destPath);
  if (existing.state === "complete") {
    return {
      path: input.destPath,
      branch: existing.output.branch,
      baseCommit: existing.output.head,
    };
  }
  if (existing.state === "partial") {
    throw new WorktreeConflictError(input.destPath);
  }

  const baseCommit = await resolveBaseCommit(input.repoPath, input.baseRef);
  try {
    await gitExec(input.repoPath, [
      "worktree",
      "add",
      "-b",
      input.branch,
      input.destPath,
      baseCommit,
    ]);
  } catch (err) {
    // 上次崩溃可能已经创建了同名分支；-B 复用并重置到基线
    if (!/already exists/i.test(String(err))) throw err;
    await gitExec(input.repoPath, [
      "worktree",
      "add",
      "-B",
      input.branch,
      input.destPath,
      baseCommit,
    ]);
  }
  await gitExec(input.repoPath, ["worktree", "lock", input.destPath]);

  return { path: input.destPath, branch: input.branch, baseCommit };
}

export async function removeWorktree(path: string): Promise<void> {
  const commonDir = await gitExec(path, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  const repoPath = dirname(commonDir);
  try {
    await gitExec(repoPath, ["worktree", "unlock", path]);
  } catch {
    /* 未加锁时忽略 */
  }
  await gitExec(repoPath, ["worktree", "remove", "--force", path]);
  await gitExec(repoPath, ["worktree", "prune"]);
}
