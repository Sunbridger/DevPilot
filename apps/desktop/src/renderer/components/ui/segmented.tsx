import { cn } from "../../lib/utils.ts";

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: Array<{ value: T; label: string; count?: number }>;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-0.5 rounded-md bg-surface-selected p-0.5",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            role="tab"
            aria-selected={active}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-6 shrink-0 items-center gap-1.5 rounded px-2 text-caption whitespace-nowrap transition-colors",
              active
                ? "bg-surface text-ink shadow-sm"
                : "text-ink-3 hover:text-ink",
            )}
          >
            {option.label}
            {option.count !== undefined ? (
              <span className="tabular text-micro text-ink-3">{option.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
