import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/utils.ts";

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }
>(function IconButton({ className, active, ...props }, ref) {
  return (
    <button
      ref={ref}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-surface-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40",
        active && "bg-surface-selected text-ink",
        className,
      )}
      {...props}
    />
  );
});
