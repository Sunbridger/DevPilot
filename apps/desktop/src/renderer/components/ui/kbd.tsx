import { cn } from "../../lib/utils.ts";

export function Kbd({ children, className }: { children: string; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded border border-line bg-surface px-1 font-sans text-micro text-ink-3",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
