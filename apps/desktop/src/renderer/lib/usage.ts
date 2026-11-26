import type { TaskEvent } from "./types.ts";

export interface UsageTotals {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
}

export function emptyUsage(): UsageTotals {
  return {
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
  };
}

/** 汇总 result 事件里的成本与 token；旧数据的 result 没有 usage，只累加成本。 */
export function usageFromEvents(events: TaskEvent[]): UsageTotals {
  const totals = emptyUsage();

  for (const event of events) {
    if (event.kind !== "result" || !event.payload) continue;
    try {
      const payload = JSON.parse(event.payload) as {
        costUsd?: unknown;
        usage?: {
          inputTokens?: unknown;
          outputTokens?: unknown;
          cacheReadTokens?: unknown;
          cacheCreationTokens?: unknown;
        };
      };
      if (typeof payload.costUsd === "number") {
        totals.costUsd += payload.costUsd;
      }
      const usage = payload.usage;
      if (usage) {
        totals.inputTokens +=
          typeof usage.inputTokens === "number" ? usage.inputTokens : 0;
        totals.outputTokens +=
          typeof usage.outputTokens === "number" ? usage.outputTokens : 0;
        totals.cacheReadTokens +=
          typeof usage.cacheReadTokens === "number" ? usage.cacheReadTokens : 0;
        totals.cacheCreationTokens +=
          typeof usage.cacheCreationTokens === "number"
            ? usage.cacheCreationTokens
            : 0;
      }
    } catch {
      /* 忽略无法解析的历史日志 */
    }
  }

  totals.totalTokens =
    totals.inputTokens +
    totals.outputTokens +
    totals.cacheReadTokens +
    totals.cacheCreationTokens;
  return totals;
}

export function hasUsage(usage: UsageTotals): boolean {
  return usage.costUsd > 0 || usage.totalTokens > 0;
}
