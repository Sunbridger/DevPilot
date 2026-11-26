const relative = new Intl.RelativeTimeFormat("zh-CN", { numeric: "auto" });

export function timeAgo(ts: number | null | undefined): string {
  if (!ts) return "—";
  const delta = Date.now() - ts;
  const abs = Math.abs(delta);
  if (abs < 60_000) return "刚刚";
  if (abs < 3_600_000) return relative.format(-Math.round(delta / 60_000), "minute");
  if (abs < 86_400_000) return relative.format(-Math.round(delta / 3_600_000), "hour");
  if (abs < 30 * 86_400_000) {
    return relative.format(-Math.round(delta / 86_400_000), "day");
  }
  return new Date(ts).toLocaleDateString("zh-CN", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function dateTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function duration(ms: number | null | undefined): string {
  if (!ms || ms < 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

/** 固定汇率估算；成本原始数据来自 SDK 的 USD 计费。 */
export const CNY_PER_USD = 7.2;

export function money(usd: number | null | undefined): string {
  if (!usd) return "—";
  const cny = usd * CNY_PER_USD;
  return `¥${cny.toFixed(cny < 0.1 ? 3 : 2)}`;
}

export function number(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("zh-CN");
}

export function formatTokens(value: number | null | undefined): string {
  if (value === null || value === undefined || value < 0) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 100_000) return `${Math.round(value / 1_000)}k`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

export function percent(value: number | null | undefined): string {
  if (!value && value !== 0) return "—";
  return `${Math.round(value * 100)}%`;
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function fileName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}
