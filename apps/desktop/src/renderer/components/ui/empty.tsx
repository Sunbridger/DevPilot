import type { ReactNode } from "react";
import { cn } from "../../lib/utils.ts";

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-1 flex-col items-center justify-center gap-2 px-8 py-16 text-center",
        className,
      )}
    >
      {icon ? <div className="mb-1 text-ink-faint">{icon}</div> : null}
      <p className="text-label font-medium text-ink">{title}</p>
      {description ? (
        <p className="max-w-[320px] text-caption leading-5 text-ink-3">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
