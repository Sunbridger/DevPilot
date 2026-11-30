import type { AgentStatus, TaskDetail, TaskEvent } from "../../lib/types.ts";
import { CNY_PER_USD, money } from "../../lib/format.ts";
import {
  deepSeekCostFromEvents,
  formatCny,
} from "../../lib/deepseek-pricing.ts";
import { usageFromEvents } from "../../lib/usage.ts";
import { stepElapsedMs } from "./step-model.ts";

/** 各步纯执行耗时之和；事件缺失时退回任务墙钟时间。 */
export function runElapsedMs(
  task: Pick<TaskDetail, "startedAt" | "finishedAt">,
  events: TaskEvent[],
  now = Date.now(),
): number | null {
  const executed = stepElapsedMs(events, now).reduce((sum, value) => sum + value, 0);
  if (executed > 0) return executed;
  return task.startedAt ? (task.finishedAt ?? now) - task.startedAt : null;
}

export function runCost(
  task: Pick<TaskDetail, "costUsd">,
  events: TaskEvent[],
  agent: AgentStatus | undefined,
): { text: string; title: string } | null {
  const usage = usageFromEvents(events);
  if (agent?.costReliable ?? true) {
    const usd = usage.costUsd > 0 ? usage.costUsd : task.costUsd;
    return {
      text: money(usd),
      title: `按 1 USD = ${CNY_PER_USD} CNY 估算；以账单为准`,
    };
  }
  const estimated =
    agent?.provider === "custom"
      ? deepSeekCostFromEvents(events, agent.model ?? null)
      : null;
  if (estimated && estimated.events > 0) {
    return {
      text: formatCny(estimated.cny),
      title: "按 DeepSeek 官方定价估算（含峰谷价），以账单为准",
    };
  }
  return {
    text: "以账单为准",
    title: "自定义模型端点不返回准确费用",
  };
}
