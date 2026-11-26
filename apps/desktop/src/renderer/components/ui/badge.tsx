import type { HTMLAttributes } from "react";
import { cn } from "../../lib/utils.ts";

export function Badge({
  className,
  tone = "neutral",
  ...props
}: HTMLAttributes<HTMLSpanElement> & {
  tone?: "neutral" | "accent" | "warning" | "success" | "danger" | "agent";
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-full border px-1.5 text-micro font-medium tabular",
        tone === "neutral" && "border-line bg-surface text-ink-2",
        tone === "accent" && "border-accent/30 bg-accent-soft text-accent",
        tone === "warning" && "border-warning/30 bg-warning-soft text-warning",
        tone === "success" && "border-success/30 bg-success-soft text-success",
        tone === "danger" && "border-danger/30 bg-danger-soft text-danger",
        tone === "agent" && "border-agent/30 bg-agent/10 text-agent",
        className,
      )}
      {...props}
    />
  );
}
