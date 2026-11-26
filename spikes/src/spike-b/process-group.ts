/**
 * 进程组控制。
 *
 * 关键事实（决定了恢复策略）：
 *  - 租约过期 != 旧执行者已停止。旧 Worker 可能只是被 SIGKILL，而它派生的
 *    `pnpm test` 仍然存活并继续写文件。
 *  - 因此「接管」必须包含：探测旧进程组 -> 强杀 -> 确认清空，然后才允许继续。
 *
 * 前提：Worker 以 detached: true 启动，成为进程组组长（pgid == pid），
 * 它派生的所有子进程默认继承同一 pgid。
 */
import { execFileSync } from "node:child_process";

export function isGroupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // EPERM 说明进程存在但无权发信号，仍然算存活
    return code === "EPERM";
  }
}

export function killGroup(
  pgid: number,
  signal: NodeJS.Signals = "SIGKILL",
): boolean {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch {
    return false;
  }
}

/** 返回该进程组内仍存活的 pid 列表（macOS/Linux 的 pgrep -g） */
export function pgrepGroup(pgid: number): number[] {
  try {
    const out = execFileSync("pgrep", ["-g", String(pgid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split("\n")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
  } catch {
    return [];
  }
}

export async function waitGroupGone(
  pgid: number,
  timeoutMs = 3000,
  intervalMs = 50,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pgrepGroup(pgid).length === 0) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return pgrepGroup(pgid).length === 0;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
