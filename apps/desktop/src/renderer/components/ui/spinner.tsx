import { Loader2 } from "lucide-react";
import { cn } from "../../lib/utils.ts";

export function Spinner({ className }: { className?: string }) {
  return (
    <Loader2
      className={cn("size-3.5 animate-spin text-ink-3", className)}
      aria-hidden
    />
  );
}
