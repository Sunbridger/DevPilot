import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { gitExec } from "./exec.ts";

export type MergeFailureCode =
  | "DIRTY_TREE"
  | "BRANCH_CHECKED_OUT"
  | "CONFLICT"
  | "MERGE_FAILED";

export interface MergeInput {
  repoPath: string;
  targetBranch: string;
  sourceBranch: string;
  message: string;
  /** 目标分支未被 checkout 时，临时 worktree 的父目录 */
  tempRoot: string;
}

export type MergeResult =
  | { ok: true; commit: string; inPlace: boolean }
  | { ok: false; code: MergeFailureCode; files?: string[] };

function validBranch(name: string): boolean {
  return (
    /^[A-Za-z0-9._/-]+$/.test(name) &&
    !name.startsWith("-") &&
    !name.includes("..")
  );
}

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

export async function listBranches(repoPath: string): Promise<string[]> {
  const out = await gitExec(repoPath, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads",
  ]);
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .sort();
}

export async function currentBranch(repoPath: string): Promise<string | null> {
  const out = (await gitExec(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  return out === "HEAD" ? null : out;
}

export async function isDirty(repoPath: string): Promise<boolean> {
  return (await gitExec(repoPath, ["status", "--porcelain"])).trim().length > 0;
}

export async function branchExists(
  repoPath: string,
  branch: string,
): Promise<boolean> {
  if (!validBranch(branch)) return false;
  try {
    await gitExec(repoPath, ["rev-parse", "--verify", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

/**
 * 把 worktree 里的改动提交到当前分支（DevPilot 自己的 devpilot/* 分支）。
 * 没有改动时返回 null。使用固定的作者信息，避免用户仓库缺 user.email 时提交失败。
 */
export async function commitAll(
  worktreePath: string,
  message: string,
): Promise<string | null> {
  if (!(await isDirty(worktreePath))) return null;
  await gitExec(worktreePath, ["add", "-A"]);
  await gitExec(worktreePath, [
    "-c",
    "user.name=DevPilot",
    "-c",
    "user.email=devpilot@local",
    "commit",
    "-m",
    message,
  ]);
  return (await gitExec(worktreePath, ["rev-parse", "HEAD"])).trim();
}

export async function deleteBranch(repoPath: string, branch: string): Promise<void> {
  if (!validBranch(branch)) throw new Error("INVALID_BRANCH");
  await gitExec(repoPath, ["branch", "-d", "--", branch]);
}

interface WorktreeEntry {
  path: string;
  branch: string | null;
}

async function listWorktrees(repoPath: string): Promise<WorktreeEntry[]> {
  const out = await gitExec(repoPath, ["worktree", "list", "--porcelain"]);
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current) entries.push(current);
      current = { path: line.slice("worktree ".length).trim(), branch: null };
      continue;
    }
    if (current && line.startsWith("branch ")) {
      const ref = line.slice("branch ".length).trim();
      current.branch = ref.replace(/^refs\/heads\//, "");
    }
  }
  if (current) entries.push(current);
  return entries;
}

async function hasMergeHead(cwd: string): Promise<boolean> {
  try {
    await gitExec(cwd, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
    return true;
  } catch {
    return false;
  }
}

async function runMerge(
  cwd: string,
  sourceBranch: string,
  message: string,
  inPlace: boolean,
): Promise<MergeResult> {
  try {
    await gitExec(cwd, ["merge", "--no-ff", sourceBranch, "-m", message]);
  } catch {
    let files: string[] = [];
    try {
      files = (await gitExec(cwd, ["diff", "--name-only", "--diff-filter=U"]))
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      files = [];
    }
    try {
      await gitExec(cwd, ["merge", "--abort"]);
    } catch {
      /* 没有可中止的 merge 时忽略 */
    }
    if (await hasMergeHead(cwd)) {
      // abort 没有生效时再尝试一次 reset --merge，绝不留半合并状态
      try {
        await gitExec(cwd, ["reset", "--merge"]);
      } catch {
        /* 下面统一复核 */
      }
      if (await hasMergeHead(cwd)) return { ok: false, code: "MERGE_FAILED" };
    }
    return files.length > 0
      ? { ok: false, code: "CONFLICT", files }
      : { ok: false, code: "MERGE_FAILED" };
  }
  const commit = (await gitExec(cwd, ["rev-parse", "HEAD"])).trim();
  return { ok: true, commit, inPlace };
}

/**
 * 把 sourceBranch 合并进 targetBranch。
 * 目标分支被主工作区 checkout 时就地合并（要求干净）；否则在临时 worktree 中合并后删除。
 */
export async function mergeBranch(input: MergeInput): Promise<MergeResult> {
  const { repoPath, targetBranch, sourceBranch, message, tempRoot } = input;
  if (!validBranch(targetBranch) || !validBranch(sourceBranch)) {
    return { ok: false, code: "MERGE_FAILED" };
  }

  const worktrees = await listWorktrees(repoPath);
  const owners = worktrees.filter((entry) => entry.branch === targetBranch);
  const checkedOutElsewhere = owners.some((entry) => !samePath(entry.path, repoPath));
  if (checkedOutElsewhere) {
    return { ok: false, code: "BRANCH_CHECKED_OUT" };
  }

  if (owners.some((entry) => samePath(entry.path, repoPath))) {
    if (await isDirty(repoPath)) return { ok: false, code: "DIRTY_TREE" };
    return runMerge(repoPath, sourceBranch, message, true);
  }

  mkdirSync(tempRoot, { recursive: true });
  const tempPath = join(tempRoot, `.merge-${randomUUID().slice(0, 8)}`);
  try {
    await gitExec(repoPath, ["worktree", "add", "--quiet", tempPath, targetBranch]);
  } catch {
    return { ok: false, code: "MERGE_FAILED" };
  }

  try {
    return await runMerge(tempPath, sourceBranch, message, false);
  } finally {
    try {
      await gitExec(repoPath, ["worktree", "remove", "--force", tempPath]);
    } catch {
      /* 临时目录可能已被清理 */
    }
    try {
      await gitExec(repoPath, ["worktree", "prune"]);
    } catch {
      /* 忽略 */
    }
  }
}
