import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils.ts";

export interface DropdownOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

export function Dropdown({
  value,
  onChange,
  options,
  placeholder = "请选择",
  variant = "default",
  className,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: DropdownOption[];
  placeholder?: string;
  variant?: "default" | "ghost";
  className?: string;
  ariaLabel?: string;
}) {
  const selected = options.find((option) => option.value === value) ?? null;

  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(next) => onChange(typeof next === "string" ? next : "")}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        className={cn(
          "flex min-w-0 items-center gap-2 text-left outline-none transition-colors",
          variant === "default" &&
            "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-label text-ink hover:bg-surface-hover data-[popup-open]:border-accent/60 data-[popup-open]:ring-2 data-[popup-open]:ring-accent/15",
          variant === "ghost" &&
            "-ml-1.5 h-7 rounded-md border border-transparent px-1.5 text-caption text-ink-2 hover:bg-surface-hover hover:text-ink",
          className,
        )}
      >
        {selected?.icon ? (
          <span className="shrink-0 text-ink-3">{selected.icon}</span>
        ) : null}
        <BaseSelect.Value className="min-w-0 flex-1 truncate">
          <span className="truncate">{selected?.label ?? placeholder}</span>
        </BaseSelect.Value>
        <BaseSelect.Icon className="shrink-0 text-ink-3">
          <ChevronDown className="size-3.5" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>

      <BaseSelect.Portal>
        <BaseSelect.Positioner
          sideOffset={6}
          align="start"
          className="z-[60] outline-none"
        >
          <BaseSelect.Popup className="max-h-[320px] min-w-[var(--anchor-width)] overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-menu outline-none">
            <BaseSelect.List>
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  className="flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-label text-ink outline-none data-[highlighted]:bg-surface-selected"
                >
                  {option.icon ? (
                    <span className="shrink-0 text-ink-3">{option.icon}</span>
                  ) : null}
                  <BaseSelect.ItemText className="min-w-0 flex-1 truncate">
                    {option.label}
                  </BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className="shrink-0">
                    <Check className="size-3.5 text-accent" />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
