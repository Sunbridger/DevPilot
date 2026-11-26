import type { AgentEvent, TokenUsage } from "./types.ts";

interface ModelUsageLike {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}

interface UsageLike {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

function normalizeUsage(
  modelUsage?: Record<string, ModelUsageLike>,
  usage?: UsageLike,
): TokenUsage {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheCreationTokens = 0;

  const models = modelUsage ? Object.values(modelUsage) : [];
  if (models.length > 0) {
    for (const model of models) {
      inputTokens += model.inputTokens ?? 0;
      outputTokens += model.outputTokens ?? 0;
      cacheReadTokens += model.cacheReadInputTokens ?? 0;
      cacheCreationTokens += model.cacheCreationInputTokens ?? 0;
    }
  } else if (usage) {
    inputTokens = usage.input_tokens ?? 0;
    outputTokens = usage.output_tokens ?? 0;
    cacheReadTokens = usage.cache_read_input_tokens ?? 0;
    cacheCreationTokens = usage.cache_creation_input_tokens ?? 0;
  }

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    totalTokens:
      inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens,
  };
}

/**
 * SDKMessage -> 业务事件。
 * 保持纯函数：GUI 与日志层都依赖它，不能带 IO 或时间戳。
 */
export function toAgentEvents(message: unknown): AgentEvent[] {
  const m = message as {
    type?: string;
    subtype?: string;
    session_id?: string;
    claude_code_version?: string;
    message?: { content?: unknown };
    total_cost_usd?: number;
    usage?: UsageLike;
    modelUsage?: Record<string, ModelUsageLike>;
    structured_output?: unknown;
    result?: string;
  };

  if (m?.type === "system" && m.subtype === "init") {
    return [
      {
        kind: "session_started",
        payload: {
          sessionId: m.session_id,
          claudeCodeVersion: m.claude_code_version,
        },
      },
    ];
  }

  if (m?.type === "assistant") {
    const events: AgentEvent[] = [];
    const content = m.message?.content;
    if (Array.isArray(content)) {
      for (const block of content as Array<Record<string, unknown>>) {
        if (block.type === "text") {
          events.push({ kind: "assistant_text", payload: { text: block.text } });
        } else if (block.type === "tool_use") {
          events.push({
            kind: "tool_use",
            payload: { id: block.id, name: block.name, input: block.input },
          });
        }
      }
    }
    return events;
  }

  if (m?.type === "user") {
    const events: AgentEvent[] = [];
    const content = m.message?.content;
    if (Array.isArray(content)) {
      for (const block of content as Array<Record<string, unknown>>) {
        if (block.type === "tool_result") {
          const raw = block.content;
          events.push({
            kind: "tool_result",
            payload: {
              toolUseId: block.tool_use_id,
              text: typeof raw === "string" ? raw : JSON.stringify(raw),
            },
          });
        }
      }
    }
    return events;
  }

  if (m?.type === "result") {
    return [
      {
        kind: "result",
        payload: {
          subtype: m.subtype,
          costUsd: m.total_cost_usd ?? 0,
          structured: m.structured_output ?? null,
          text: m.result ?? null,
          usage: normalizeUsage(m.modelUsage, m.usage),
        },
      },
    ];
  }

  return [];
}
