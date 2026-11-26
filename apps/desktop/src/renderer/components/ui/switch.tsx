import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { cn } from "../../lib/utils.ts";

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  label,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <BaseSwitch.Root
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-label={label}
        className={cn(
          "relative h-5 w-8 shrink-0 rounded-full border border-transparent transition-colors outline-none",
          "data-[checked]:bg-primary data-[unchecked]:bg-surface-selected",
          "focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-40",
        )}
      >
        <BaseSwitch.Thumb
          className={cn(
            "block size-4 rounded-full bg-surface shadow-sm transition-transform",
            "data-[checked]:translate-x-3.5 data-[unchecked]:translate-x-0.5",
          )}
        />
      </BaseSwitch.Root>
      {label ? <span className="text-label text-ink-2">{label}</span> : null}
    </span>
  );
}
