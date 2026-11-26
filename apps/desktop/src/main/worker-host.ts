import { app } from "electron";
import { join } from "node:path";
import { createWorkerHost } from "@devpilot/worker";
import type { WorkerHost } from "@devpilot/worker";
import { loginShellEnv } from "./shell-env.ts";

/**
 * Worker 以子进程 + ELECTRON_RUN_AS_NODE 方式启动：
 * 用的是 Electron 自带的 Node（与 better-sqlite3 的 Electron ABI 一致），
 * 同时保留可测试的 stdio RPC 传输。
 */
export function createDesktopWorkerHost(): WorkerHost {
  // 打包后 worker 作为 extraResources 放在 Resources/ 下，必须在 asar 之外
  const entry =
    process.env.DEV_PILOT_WORKER_ENTRY ??
    (app.isPackaged
      ? join(process.resourcesPath, "apps/worker/dist/bootstrap.js")
      : join(app.getAppPath(), "apps/worker/dist/bootstrap.js"));

  return createWorkerHost({
    command: process.execPath,
    args: [entry],
    env: {
      ...process.env,
      ...loginShellEnv(),
      ELECTRON_RUN_AS_NODE: "1",
      DEV_PILOT_DB_PATH: join(app.getPath("userData"), "devpilot.db"),
      DEV_PILOT_WORKTREE_ROOT: join(app.getPath("userData"), "worktrees"),
    },
  });
}
