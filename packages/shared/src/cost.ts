import { deepSeekCostFromEvents } from "./deepseek-pricing.ts";
import type { PricingEvent } from "./deepseek-pricing.ts";

/** 与运行详情的展示口径保持一致。 */
export const CNY_PER_USD = 7.2;

/**
 * 任务成本折算成人民币，供预算判定与界面共用：
 * DeepSeek 端点按事件 usage 估算；其他端点按 SDK 的 USD 成本固定汇率折算。
 */
export function taskCostCny(
  events: PricingEvent[],
  model: string | null | undefined,
  costUsd: number,
): number {
  const estimated = deepSeekCostFromEvents(events, model);
  if (estimated && estimated.events > 0) return estimated.cny;
  return Number.isFinite(costUsd) && costUsd > 0 ? costUsd * CNY_PER_USD : 0;
}
