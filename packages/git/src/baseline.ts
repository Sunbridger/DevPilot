import { rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitExec } from "./exec.ts";

/**
 * 用临时索引采集，不读写真实 Index。
 * 采集本身必须无副作用，否则崩溃恢复会互相污染。
 */
async function withTempIndex<T>(
  fn: (env: Record<string, string>) => Promise<T>,
): Promise<T> {
  const indexFile = join(tmpdir(), `devpilot-${randomUUID()}.index`);
  const env = { GIT_INDEX_FILE: indexFile };
  try {
    return await fn(env);
  } finally {
    rmSync(indexFile, { force: true });
    rmSync(`${indexFile}-lock`, { force: true });
  }
}

export async function captureWorktreeTree(
  cwd: string,
  baseTree = "HEAD",
): Promise<string> {
  return withTempIndex(async (env) => {
    await gitExec(cwd, ["read-tree", baseTree], env);
    await gitExec(cwd, ["add", "-A"], env);
    return gitExec(cwd, ["write-tree"], env);
  });
}

export interface CollectedPatch {
  patch: string;
  stat: string;
}

export async function collectPatch(
  cwd: string,
  baseTree: string,
): Promise<CollectedPatch> {
  return withTempIndex(async (env) => {
    await gitExec(cwd, ["read-tree", baseTree], env);
    await gitExec(cwd, ["add", "-A"], env);
    const patch = await gitExec(cwd, ["diff", "--cached", "--binary", baseTree], env);
    const stat = await gitExec(cwd, ["diff", "--cached", "--stat", baseTree], env);
    return { patch, stat };
  });
}
