import type { KnowledgeStatus } from "../../lib/types.ts";
import { cn } from "../../lib/utils.ts";

const STATUS: Record<
  KnowledgeStatus,
  { label: string; dot: string; badge: string }
> = {
  draft: {
    label: "草稿",
    dot: "bg-warning",
    badge: "border-warning/25 bg-warning-soft text-warning-ink",
  },
  approved: {
    label: "已启用",
    dot: "bg-success",
    badge: "border-success/25 bg-success-soft text-success-ink",
  },
  archived: {
    label: "已停用",
    dot: "bg-ink-3",
    badge: "border-line bg-canvas text-ink-3",
  },
};

export function KnowledgeStatusBadge({
  status,
  variant = "badge",
}: {
  status: KnowledgeStatus;
  variant?: "dot" | "badge";
}) {
  const item = STATUS[status];
  if (variant === "dot") {
    return (
      <span className="inline-flex items-center gap-1.5 text-caption text-ink-2">
        <span className={cn("size-2 rounded-full", item.dot)} />
        {item.label}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-full border px-1.5 text-caption",
        item.badge,
      )}
    >
      {item.label}
    </span>
  );
}
