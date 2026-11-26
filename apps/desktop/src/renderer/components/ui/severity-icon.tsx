import { cn } from "../../lib/utils.ts";
import type { Severity } from "../../lib/types.ts";

const LABEL: Record<Severity, string> = {
  critical: "临界",
  high: "高",
  medium: "中",
  low: "低",
  info: "信息",
};

const TONE: Record<Severity, string> = {
  critical: "text-danger",
  high: "text-warning",
  medium: "text-[var(--warning)]",
  low: "text-info",
  info: "text-ink-3",
};

const BARS: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export function SeverityIcon({
  severity,
  showLabel,
  className,
}: {
  severity: Severity;
  showLabel?: boolean;
  className?: string;
}) {
  const filled = BARS[severity];
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <svg viewBox="0 0 16 16" width="14" height="14" className={cn("shrink-0", TONE[severity])} aria-hidden>
        {[0, 1, 2, 3].map((index) => (
          <rect
            key={index}
            x={1.5 + index * 3.4}
            y={11 - index * 2.6}
            width="2.2"
            height={3 + index * 2.6}
            rx="0.8"
            fill="currentColor"
            opacity={index < filled ? 1 : 0.22}
          />
        ))}
      </svg>
      {showLabel ? (
        <span className="text-caption text-ink-2">{LABEL[severity]}</span>
      ) : null}
    </span>
  );
}

export function severityLabel(severity: Severity): string {
  return LABEL[severity];
}
