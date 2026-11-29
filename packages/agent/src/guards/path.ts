import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

export class PathEscapeError extends Error {
  readonly root: string;
  readonly target: string;

  constructor(root: string, target: string) {
    super(`path escapes worktree: ${target}`);
    this.name = "PathEscapeError";
    this.root = root;
    this.target = target;
  }
}

/**
 * 用 realpath.native 取磁盘上的真实大小写；APFS 默认大小写不敏感，
 * path.relative 却区分大小写，不规范化会误判 worktree 内的合法路径。
 */
function canonical(path: string): string {
  return realpathSync.native(path);
}

/** 目标或其父目录可能尚不存在：向上找到最近存在的祖先，再拼回剩余段 */
function nearestExisting(path: string): string {
  const rest: string[] = [];
  let current = path;
  for (;;) {
    try {
      return join(canonical(current), ...rest.slice().reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return current;
      rest.push(basename(current));
      current = parent;
    }
  }
}

/**
 * 悬空符号链接：realpath 会抛 ENOENT，但它仍能指向 worktree 外。
 * 必须按 readlink 的目标判定，否则 Write 会跟随链接在外部创建文件。
 */
function resolveTarget(target: string): string {
  try {
    const stat = lstatSync(target);
    if (stat.isSymbolicLink()) {
      const link = readlinkSync(target);
      return nearestExisting(
        isAbsolute(link) ? link : join(dirname(target), link),
      );
    }
    return canonical(target);
  } catch {
    return nearestExisting(target);
  }
}

/**
 * 文件工具（Read/Edit/Write）不在沙箱内，越界必须由这里拦住。
 * 不能用字符串前缀：/repo-evil、符号链接、.. 都要靠 realpath + relative。
 */
export async function assertInsideWorktree(
  root: string,
  target: string,
): Promise<void> {
  const realRoot = canonical(root);
  const realTarget = resolveTarget(target);

  const rel = relative(realRoot, realTarget);
  if (rel === "") return;
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new PathEscapeError(realRoot, realTarget);
  }
}

/** 任一允许根目录通过即可；全部失败时抛出第一个错误。 */
export async function assertInsideAnyRoot(
  roots: string[],
  target: string,
): Promise<void> {
  let failure: unknown = null;
  for (const root of roots) {
    try {
      await assertInsideWorktree(root, target);
      return;
    } catch (err) {
      if (failure === null) failure = err;
    }
  }
  if (failure instanceof Error) throw failure;
  throw new PathEscapeError(roots[0] ?? "", target);
}
