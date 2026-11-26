/**
 * 自定义进程启动：验证「我们能拿到 SDK 子进程的真实 pid / 进程组」。
 *
 * 背景：query() 返回的 Query 对象不是 ChildProcess，不能直接 kill。
 * SDK 提供了 spawnClaudeCodeProcess 钩子，让我们自己 spawn 并保留句柄。
 * 返回的 ChildProcess 满足 SpawnedProcess 接口。
 *
 * 注意 SDK 的关闭时序：abort 时它先关 stdin 等约 2 秒，再触发 SpawnOptions.signal。
 * 因此崩溃接管场景不能依赖这个 signal，必须自己按进程组强杀。
 */
import { spawn } from "node:child_process";
import type { SpawnOptions, SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";

export interface ProcessRecord {
  pid: number;
  pgid: number;
  command: string;
  startedAt: number;
}

export interface SpawnRecorder {
  spawnFn: (options: SpawnOptions) => SpawnedProcess;
  records: ProcessRecord[];
  killAll: () => void;
}

export function createSpawnRecorder(): SpawnRecorder {
  const records: ProcessRecord[] = [];

  const spawnFn = (options: SpawnOptions): SpawnedProcess => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"],
      // detached: 子进程成为进程组组长（pgid === pid），
      // 它派生的 Bash 子进程会继承同一 pgid，才能被整组清杀。
      detached: true,
    });

    const pid = child.pid;
    if (pid) {
      records.push({
        pid,
        pgid: pid,
        command: options.command,
        startedAt: Date.now(),
      });

      const killTree = () => {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          /* already gone */
        }
      };
      options.signal.addEventListener("abort", killTree, { once: true });
      child.on("exit", () =>
        options.signal.removeEventListener("abort", killTree),
      );
    }

    return child as unknown as SpawnedProcess;
  };

  const killAll = () => {
    for (const r of records) {
      try {
        process.kill(-r.pgid, "SIGKILL");
      } catch {
        /* already gone */
      }
    }
  };

  return { spawnFn, records, killAll };
}
