import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { toAgentEvents } from "./messages.ts";
import {
  buildExecuteOptions,
  buildPlanOptions,
  buildSummaryOptions,
} from "./policies.ts";
import type { AgentEvent, AgentRunRequest, AgentRunResult } from "./types.ts";

/** blockReadsOutsideWorkingDirectories 需要 2.1.257；blockWrites 需要 2.1.314。取高者。 */
export const MIN_CLI_VERSION = "2.1.314";

export function versionAtLeast(
  version: string | undefined,
  minimum: string,
): boolean {
  if (!version) return false;
  const a = version.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return true;
}

/**
 * 一次 Agent 会话。
 * 这里只负责「跑完并归一化事件」，不决定业务状态 —— 状态由 Task Manager 掌握。
 */
export async function runAgent(
  req: AgentRunRequest,
  onEvent: (event: AgentEvent) => unknown,
  deps: { queryFn?: typeof query } = {},
): Promise<AgentRunResult> {
  const base =
    req.phase === "plan"
      ? buildPlanOptions({ cwd: req.cwd, readableDirs: req.readableDirs })
      : req.phase === "summary"
        ? buildSummaryOptions({ cwd: req.cwd })
        : buildExecuteOptions({
            cwd: req.cwd,
            allowBash: req.permissions?.allowBash ?? true,
            allowNetwork: req.permissions?.allowNetwork ?? true,
          });

  const controller = new AbortController();
  const options: Options = {
    ...base,
    maxTurns: req.limits.maxTurns,
    maxBudgetUsd: req.limits.maxBudgetUsd,
    abortController: controller,
  };
  if (req.executablePath) {
    (options as unknown as Record<string, unknown>).pathToClaudeCodeExecutable =
      req.executablePath;
  }
  if (req.outputSchema) {
    (options as unknown as Record<string, unknown>).outputFormat = {
      type: "json_schema",
      schema: req.outputSchema,
    };
  }

  const forwardAbort = () => controller.abort();
  if (req.signal) {
    if (req.signal.aborted) controller.abort();
    else req.signal.addEventListener("abort", forwardAbort, { once: true });
  }

  const timer = setTimeout(() => controller.abort(), req.limits.timeoutMs);
  const result: AgentRunResult = {
    sessionId: "",
    subtype: "error_during_execution",
    costUsd: 0,
  };

  try {
    const conversation = (deps.queryFn ?? query)({ prompt: req.prompt, options });
    for await (const message of conversation) {
      for (const event of toAgentEvents(message)) {
        if (event.kind === "session_started") {
          const p = event.payload as {
            sessionId?: string;
            claudeCodeVersion?: string;
          };
          result.sessionId = p.sessionId ?? "";
          result.claudeCodeVersion = p.claudeCodeVersion;

          // 版本过旧时 sandbox.* 设置可能被忽略：必须在会话刚开始时就停，
          // 而不是等整轮跑完再报错。
          if (!versionAtLeast(p.claudeCodeVersion, MIN_CLI_VERSION)) {
            controller.abort();
            throw new Error(`CLI_TOO_OLD: ${p.claudeCodeVersion}`);
          }
        } else if (event.kind === "result") {
          const p = event.payload as {
            subtype?: string;
            costUsd?: number;
            structured?: unknown;
            text?: string | null;
            usage?: AgentRunResult["usage"];
          };
          result.subtype = p.subtype ?? "error_during_execution";
          result.costUsd = p.costUsd ?? 0;
          result.structured = p.structured ?? undefined;
          result.text = p.text ?? undefined;
          result.usage = p.usage;
        }
        await onEvent(event);
      }
    }
  } catch (error) {
    // 版本门槛必须向上抛，让调用方看到明确的 CLI_TOO_OLD。
    if (error instanceof Error && error.message.startsWith("CLI_TOO_OLD")) {
      throw error;
    }
    // SDK 可能在 result 事件之后抛错（例如 error_max_turns）。
    // 保留已经产生的 subtype / cost / usage，交给 TaskManager 先记账再判定。
    if (result.sessionId || result.costUsd > 0) {
      result.errorMessage =
        error instanceof Error ? error.message : String(error);
      return result;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener("abort", forwardAbort);
  }

  if (!result.sessionId) throw new Error("SESSION_NOT_STARTED");
  if (!versionAtLeast(result.claudeCodeVersion, MIN_CLI_VERSION)) {
    throw new Error(`CLI_TOO_OLD: ${result.claudeCodeVersion}`);
  }
  return result;
}
