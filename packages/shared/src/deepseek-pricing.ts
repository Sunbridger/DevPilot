/**
 * DeepSeek 官方定价（人民币 / 1M tokens）。
 * 来源：https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
 * 价格表为高峰价；非高峰时段为半价。
 */
interface PeakRates {
  cacheHit: number;
  cacheMiss: number;
  output: number;
}

const FLASH: PeakRates = { cacheHit: 0.04, cacheMiss: 2, output: 8 };
const PRO: PeakRates = { cacheHit: 0.3, cacheMiss: 9, output: 27 };

const MODELS: Record<string, PeakRates> = {
  "deepseek-flash": FLASH,
  "deepseek-v4-flash": FLASH,
  "deepseek-v4-flash-vision-exp": FLASH,
  "deepseek-pro": PRO,
  "deepseek-v4-pro": PRO,
};

/** 估算所需的 result 事件字段；与前端 TaskEvent 兼容。 */
export interface PricingEvent {
  kind: string;
  payload: string | null;
  ts: number;
}

export interface DeepSeekCost {
  cny: number;
  events: number;
}

function ratesFor(model: string | null | undefined): PeakRates | null {
  if (!model) return null;
  const key = model.toLowerCase();
  return (
    MODELS[key] ??
    (key.includes("flash") ? FLASH : key.includes("pro") ? PRO : null)
  );
}

/** 高峰：北京时间周一至周五 09:00–12:00、14:00–18:00；法定节假日未单独处理。 */
export function isDeepSeekPeak(ts: number): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date(ts));

  const weekday = parts.find((part) => part.type === "weekday")?.value ?? "";
  const hourPart = Number(
    parts.find((part) => part.type === "hour")?.value ?? "0",
  );
  const hour = hourPart % 24;
  if (weekday === "Sat" || weekday === "Sun") return false;
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18);
}

/**
 * 从 result 事件汇总 DeepSeek 成本。
 * cacheRead 按命中价；input + cacheCreation 按未命中价；output 按输出价。
 */
export function deepSeekCostFromEvents(
  events: PricingEvent[],
  model: string | null | undefined,
): DeepSeekCost | null {
  const rates = ratesFor(model);
  if (!rates) return null;

  let cny = 0;
  let priced = 0;

  for (const event of events) {
    if (event.kind !== "result" || !event.payload) continue;
    let usage: {
      inputTokens?: unknown;
      outputTokens?: unknown;
      cacheReadTokens?: unknown;
      cacheCreationTokens?: unknown;
    };
    try {
      const payload = JSON.parse(event.payload) as { usage?: typeof usage };
      if (!payload.usage) continue;
      usage = payload.usage;
    } catch {
      continue;
    }

    const number = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) ? value : 0;
    const input = number(usage.inputTokens) + number(usage.cacheCreationTokens);
    const cacheHit = number(usage.cacheReadTokens);
    const output = number(usage.outputTokens);
    if (input + cacheHit + output === 0) continue;

    const peak = isDeepSeekPeak(event.ts);
    const factor = peak ? 1 : 0.5;
    cny +=
      (input * rates.cacheMiss * factor +
        cacheHit * rates.cacheHit * factor +
        output * rates.output * factor) /
      1_000_000;
    priced += 1;
  }

  return { cny, events: priced };
}

export function formatCny(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  return `¥${value.toFixed(value < 0.1 ? 3 : 2)}`;
}
