import { app, BrowserWindow, Menu, dialog, shell } from "electron";
import { join } from "node:path";
import { existsSync } from "node:fs";
import type { IpcRequest, TaskNotification, WorkerEvent } from "@devpilot/shared";
import { createDesktopWorkerHost } from "./worker-host.ts";
import { createMainWindow } from "./windows.ts";
import { registerIpc } from "./ipc/register.ts";
import { notify } from "./notifications.ts";
import { runSelfTest } from "./self-test.ts";

app.setName("DevPilot");
const selfTest = process.argv.includes("--self-test");

interface UpdateCheckResult {
  status: "no_release" | "up_to_date" | "update_available" | "error";
  current: string;
  latest?: string;
  url?: string | null;
  notes?: string | null;
  error?: string;
}

// 发布仓库：在「检查更新」中读取最新 GitHub Release
const RELEASES_API =
  "https://api.github.com/repos/Sunbridger/devpilot/releases/latest";

function compareVersions(a: string, b: string): number {
  const parse = (value: string) =>
    value
      .replace(/^v/i, "")
      .split(/[.+-]/)
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 读取 GitHub Releases 的最新版本，与当前应用版本比较。 */
async function checkForUpdates(): Promise<UpdateCheckResult> {
  const current = app.getVersion();
  try {
    const response = await fetch(RELEASES_API, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "DevPilot",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return { status: "no_release", current };
    if (!response.ok) {
      return { status: "error", current, error: `HTTP ${response.status}` };
    }
    const data = (await response.json()) as {
      tag_name?: unknown;
      html_url?: unknown;
      body?: unknown;
    };
    const latest =
      typeof data.tag_name === "string"
        ? data.tag_name.replace(/^v/i, "").trim()
        : "";
    if (!latest) {
      return { status: "error", current, error: "Release 缺少 tag_name" };
    }
    return {
      status:
        compareVersions(latest, current) > 0 ? "update_available" : "up_to_date",
      current,
      latest,
      url: typeof data.html_url === "string" ? data.html_url : null,
      notes: typeof data.body === "string" ? data.body : null,
    };
  } catch (error) {
    return { status: "error", current, error: String(error) };
  }
}

if (selfTest) {
  app.whenReady().then(async () => {
    app.exit(await runSelfTest());
  });
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const host = createDesktopWorkerHost();
  let mainWindow: BrowserWindow | null = null;
  let settingsCache: { at: number; value: Record<string, string> } | null = null;
  let pendingIssue: string | null = null;

  function ensureWindow(): BrowserWindow {
    if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
    mainWindow = createMainWindow();
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
    return mainWindow;
  }

  async function notifySettings(): Promise<Record<string, string>> {
    const now = Date.now();
    if (settingsCache && now - settingsCache.at < 30_000) {
      return settingsCache.value;
    }
    try {
      const value = (await host.call({
        ch: "settings.get",
      } as IpcRequest)) as Record<string, string>;
      settingsCache = { at: now, value };
      return value;
    } catch {
      return { "notify.enabled": "true" };
    }
  }

  function openIssue(issueId: string): void {
    pendingIssue = issueId;
    const window = ensureWindow();
    window.show();
    window.focus();
    const send = () => window.webContents.send("devpilot:open-issue", issueId);
    if (window.webContents.isLoadingMainFrame()) {
      window.webContents.once("did-finish-load", send);
    } else {
      send();
    }
  }

  async function handleTaskNotification(
    notification: TaskNotification,
  ): Promise<void> {
    const settings = await notifySettings();
    if (settings["notify.enabled"] === "false") return;
    const key =
      notification.kind === "plan_review"
        ? "notify.plan_review"
        : notification.kind === "completed"
          ? "notify.completed"
          : "notify.failed";
    if (settings[key] === "false") return;

    const title =
      notification.kind === "plan_review"
        ? "方案待审批"
        : notification.kind === "completed"
          ? "修复完成"
          : notification.kind === "autofix_blocked"
            ? "自动修复未启动"
            : "修复失败";

    notify(
      notification.kind,
      title,
      notification.issueTitle,
      notification.issueId
        ? () => openIssue(notification.issueId)
        : undefined,
    );
  }

  async function refreshBadge(): Promise<void> {
    try {
      const stats = (await host.call({
        ch: "issues.stats",
      } as IpcRequest)) as { pendingReview?: number };
      const pending = stats.pendingReview ?? 0;
      app.dock?.setBadge(pending > 0 ? String(pending) : "");
    } catch {
      /* 启动早期 worker 可能还没就绪 */
    }
  }

  app.whenReady().then(async () => {
    await host.start();
    if (!app.isPackaged) {
      try {
        app.dock?.setIcon(join(app.getAppPath(), "resources/icon.png"));
      } catch {
        /* dev 图标缺失不影响运行 */
      }
    }
    // 不提供默认的 Cmd+W Close：Cmd+W 留给渲染层关闭标签页。
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: app.name,
          submenu: [
            { role: "about" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        { role: "editMenu" },
        { role: "viewMenu" },
        { role: "windowMenu" },
      ]),
    );
    ensureWindow();
    registerIpc((request) => {
      if (request.ch === "app.info") {
        const info = { version: app.getVersion(), electron: process.versions.electron };
        return host.call(request).then((value) => ({ ...(value as object), ...info }));
      }
      if (request.ch === "app.pickDirectory") {
        const { defaultPath } = (request.args ?? {}) as {
          defaultPath?: string;
        };
        const owner = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
        const options = {
          properties: ["openDirectory", "createDirectory"] as (
            | "openDirectory"
            | "createDirectory"
          )[],
          defaultPath,
        };
        return (owner
          ? dialog.showOpenDialog(owner, options)
          : dialog.showOpenDialog(options)
        ).then((result) =>
          result.canceled
            ? null
            : { path: result.filePaths[0] ?? null },
        );
      }
      if (request.ch === "app.pendingIssue") {
        const value = pendingIssue;
        pendingIssue = null;
        return Promise.resolve(value);
      }
      if (request.ch === "updates.check") {
        return checkForUpdates();
      }
      if (request.ch === "app.revealWorktree") {
        const taskId = (request.args as { taskId: string }).taskId;
        return host
          .call({ ch: "tasks.workspace", args: { taskId } } as IpcRequest)
          .then((value) => {
            const { path: target } = value as { path: string };
            if (!existsSync(target)) {
              return Promise.reject(new Error("WORKSPACE_MISSING"));
            }
            return shell.openPath(target).then((error) => {
              if (error) throw new Error(error);
              return true;
            });
          });
      }
      return host.call(request);
    });

    host.onEvent((raw) => {
      const event = raw as WorkerEvent;
      const window = mainWindow;
      if (window && !window.isDestroyed()) {
        window.webContents.send("devpilot:event", event);
      }
      if (event.type === "task_notification") {
        void handleTaskNotification(event.notification);
      }
      if (event.type === "task_changed") {
        void refreshBadge();
      }
    });

    void refreshBadge();

    app.on("activate", () => {
      ensureWindow();
      void refreshBadge();
    });
  });

  app.on("second-instance", () => {
    const window = ensureWindow();
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });

  // 关窗不退出：任务可能仍在跑，进程由托盘控制
  app.on("window-all-closed", () => {
    /* keep running */
  });

  app.on("before-quit", () => {
    void host.stop();
  });
}
