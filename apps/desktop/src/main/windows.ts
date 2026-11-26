import { BrowserWindow, shell } from "electron";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** 打包后主进程位于 out/main/index.js：preload 与 renderer 都是它的兄弟目录 */
function sibling(name: string): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", name);
}

export function createMainWindow(): BrowserWindow {
  const preload = sibling("preload/index.cjs");

  const window = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: "DevPilot",
    backgroundColor: "#f4f4f5",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 14 },
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      // 沙箱化 preload 必须是 CJS；这里配的是 out/preload/index.cjs
      sandbox: true,
    },
  });

  // electron-vite dev 注入 ELECTRON_RENDERER_URL；DEV_PILOT_RENDERER_URL 保留为显式覆盖
  const devUrl =
    process.env.DEV_PILOT_RENDERER_URL ?? process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    void window.loadURL(devUrl);
  } else {
    const renderer = sibling("renderer/index.html");
    if (!existsSync(renderer)) {
      console.error("RENDERER_MISSING", renderer);
    }
    void window.loadFile(renderer);
  }

  window.once("ready-to-show", () => window.show());

  // 外部链接交给系统浏览器；应用内永远不打开新窗口。
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  window.webContents.on("did-fail-load", (_event, code, description, url) => {
    console.error("RENDERER_LOAD_FAILED", code, description, url);
  });
  window.webContents.on("preload-error", (_event, path, error) => {
    console.error("PRELOAD_FAILED", path, String(error));
  });

  return window;
}
