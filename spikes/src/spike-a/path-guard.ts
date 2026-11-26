/**
 * 文件工具的路径守卫。
 *
 * 三条必须处理的情况，任何「字符串前缀判断」都会漏：
 *  1. /repo-evil 以 /repo 开头，但不是它的子路径；
 *  2. 指向外部的符号链接；
 *  3. .. 穿越。
 *
 * 做法：两边都 realpath 后再 path.relative。注意不要在比较前 toLowerCase()：
 * macOS 默认大小写不敏感，但 realpath 返回磁盘上的真实大小写。
 */
import { realpath } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  sep,
} from "node:path";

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

export async function assertInsideWorktree(
  root: string,
  target: string,
): Promise<void> {
  const realRoot = await realpath(root);

  let realTarget: string;
  try {
    realTarget = await realpath(target);
  } catch {
    // 目标可能尚不存在（Write 新文件）：对父目录求 realpath 再拼回文件名
    const parent = await realpath(dirname(target));
    realTarget = join(parent, basename(target));
  }

  const rel = relative(realRoot, realTarget);
  if (rel === "") return;
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new PathEscapeError(realRoot, realTarget);
  }
}
