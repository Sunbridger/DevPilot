import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AgentRunRequest, AgentRunResult } from "@devpilot/agent";

export type WorkerAgentRunner = (
  req: AgentRunRequest,
  onEvent: (event: { kind: string; payload: unknown }) => unknown,
) => Promise<AgentRunResult>;

/** SDK 已打进 worker bundle；打包后原生 CLI 必须显式指向 asar 外的二进制。 */
export function resolveClaudeExecutable(
  env: Record<string, string | undefined> = process.env,
  resourcesPath: string | undefined = process.resourcesPath,
): string | undefined {
  if (env.DEV_PILOT_CLAUDE_BIN) return env.DEV_PILOT_CLAUDE_BIN;
  const packed = join(
    resourcesPath ?? "",
    "app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude",
  );
  return existsSync(packed) ? packed : undefined;
}

/**
 * 所有 Agent 阶段共用同一个装配层，避免某条路径漏传 executablePath。
 * 复盘 Agent 与 Plan/Execute 必须走同一个入口。
 */
export function createWorkerAgentRunner(deps: {
  runAgent: (
    req: AgentRunRequest,
    onEvent: (event: { kind: string; payload: unknown }) => unknown,
  ) => Promise<AgentRunResult>;
  executablePath?: string;
  onVersion?(version: string): void;
}): WorkerAgentRunner {
  return async (req, onEvent) => {
    const result = await deps.runAgent(
      deps.executablePath
        ? { ...req, executablePath: deps.executablePath }
        : req,
      onEvent,
    );
    if (result.claudeCodeVersion) deps.onVersion?.(result.claudeCodeVersion);
    return result;
  };
}
