import { Zap } from "lucide-react";
import { cn } from "../../lib/utils.ts";

export function AgentMark({
  size = 16,
  active,
  className,
}: {
  size?: number;
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full",
        active ? "bg-agent text-white" : "bg-agent/12 text-agent",
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <Zap style={{ width: size * 0.62, height: size * 0.62 }} strokeWidth={2.2} />
    </span>
  );
}
