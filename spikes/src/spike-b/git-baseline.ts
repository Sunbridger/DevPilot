/**
 * 基线快照采集：用「临时索引」而不是 git add -A + git reset。
 *
 * 为什么不用真实 Index：
 *   - 真实 Index 可能本来就有暂存内容，add/reset 会破坏它；
 *   - 采集失败时需要一个「回滚到某个未知状态」的动作，而回滚本身也可能失败；
 *   - 采集动作应当是无副作用的，否则恢复逻辑会互相污染。
 *
 * 做法：给 git 指定 GIT_INDEX_FILE 指向临时文件，read-tree 到基线，再 add -A。
 * 真实 Index 完全不被读写。
 *
 * 已知限制（记录，不消除）：
 *   - .gitignore 忽略的产物不会进入 tree；
 *   - 需要额外记录 `git status --ignored --porcelain` 作为环境元数据。
 */
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export interface GitEnv {
  [key: string]: string | undefined;
}

export function git(
  cwd: string,
  args: string[],
  env?: GitEnv,
): string {
  // 必须显式关闭颜色：全局 color.ui=always 时，`+` 与内容之间会插入 ANSI 转义，
  // 导致任何基于字符串的 diff 解析全部失效（本 Spike 实测踩到）。
  const safeArgs = ["-c", "color.ui=false", "-c", "core.quotepath=false", ...args];
  return execFileSync("git", safeArgs, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: env ? { ...process.env, ...env } : process.env,
  }).trimEnd();
}

function withTempIndex<T>(fn: (env: GitEnv) => T): T {
  const indexFile = join(tmpdir(), `devpilot-${randomUUID()}.index`);
  const env: GitEnv = { GIT_INDEX_FILE: indexFile };
  try {
    return fn(env);
  } finally {
    rmSync(indexFile, { force: true });
    rmSync(`${indexFile}-lock`, { force: true });
  }
}

/** 把当前工作区（含未跟踪、不含 .gitignore）写成一个 tree 对象 */
export function captureWorktreeTree(cwd: string, baseTree = "HEAD"): string {
  return withTempIndex((env) => {
    git(cwd, ["read-tree", baseTree], env);
    git(cwd, ["add", "-A"], env);
    return git(cwd, ["write-tree"], env);
  });
}

export interface CollectedPatch {
  patch: string;
  stat: string;
}

/** 相对基线 tree 采集 Agent 改动 */
export function collectPatch(cwd: string, baseTree: string): CollectedPatch {
  return withTempIndex((env) => {
    git(cwd, ["read-tree", baseTree], env);
    git(cwd, ["add", "-A"], env);
    const patch = git(cwd, ["diff", "--cached", "--binary", baseTree], env);
    const stat = git(cwd, ["diff", "--cached", "--stat", baseTree], env);
    return { patch, stat };
  });
}

export function indexIsClean(cwd: string): boolean {
  return git(cwd, ["diff", "--cached", "--quiet"]).length === 0;
}
