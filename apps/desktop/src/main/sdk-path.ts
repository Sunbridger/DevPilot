import { app } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * 打包后 SDK 的 CLI 位于 asar.unpacked。
 * 不显式指定时 SDK 会从 app.asar 内部 spawn，直接 ENOTDIR。
 */
export function resolveClaudeExecutable(): string | undefined {
  if (!app.isPackaged) return undefined;

  const candidate = join(
    process.resourcesPath,
    "app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude",
  );
  return existsSync(candidate) ? candidate : undefined;
}
