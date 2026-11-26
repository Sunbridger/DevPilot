import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: path("./out/main"),
      rollupOptions: {
        input: path("./src/main/index.ts"),
        // 只有 SDK 与 electron 必须按原包解析；workspace 包是 TS 源码，必须打进 bundle
        external: ["electron", "@anthropic-ai/claude-agent-sdk"],
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: path("./out/preload"),
      rollupOptions: {
        input: path("./src/preload/index.ts"),
        // 沙箱化 preload 不能是 ESM，强制 CJS 并固定文件名
        output: { format: "cjs", entryFileNames: "index.cjs" },
      },
    },
  },
  renderer: {
    root: path("./src/renderer"),
    plugins: [react(), tailwindcss()],
    build: {
      outDir: path("./out/renderer"),
      rollupOptions: { input: path("./src/renderer/index.html") },
    },
  },
});
