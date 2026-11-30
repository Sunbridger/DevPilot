import { useState } from "react";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils.ts";

/** 只读与编辑共用同一张可折叠卡片，保证两种状态的节奏一致。 */
export function DocSection({
  title,
  hint,
  defaultOpen = true,
  tone = "default",
  children,
}: {
  title: string;
  hint?: string;
  defaultOpen?: boolean;
  tone?: "default" | "file" | "preview";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section
      className={cn(
        "overflow-hidden rounded-card border bg-surface",
        tone === "preview"
          ? "border-dashed border-ink-3/35 bg-surface-selected/25"
          : tone === "file"
            ? "border-ink-3/25"
            : "border-line",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-surface-hover",
          tone === "file" && "bg-surface-selected/40",
        )}
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-ink-3 transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="shrink-0 text-label font-medium text-ink">{title}</span>
        {hint ? (
          <span className="min-w-0 truncate text-caption text-ink-3">
            {hint}
          </span>
        ) : null}
        <span className="ml-auto shrink-0 text-caption text-ink-3">
          {open ? "收起" : "展开"}
        </span>
      </button>
      {open ? (
        <div className="border-t border-line-soft px-4 py-3">{children}</div>
      ) : null}
    </section>
  );
}
