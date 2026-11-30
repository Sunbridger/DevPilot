import { Menu as BaseMenu } from "@base-ui/react/menu";
import type { ReactElement, ReactNode } from "react";
import { cn } from "../../lib/utils.ts";

export function Menu({
  trigger,
  children,
  align = "start",
  side = "bottom",
  className,
}: {
  trigger: ReactElement;
  children: ReactNode;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
}) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          align={align}
          side={side}
          sideOffset={6}
          className="z-50 outline-none"
        >
          <BaseMenu.Popup
            className={cn(
              "min-w-[180px] rounded-lg border border-line bg-surface p-1 shadow-menu outline-none",
              className,
            )}
          >
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function MenuItem({
  children,
  onClick,
  disabled,
  danger,
  shortcut,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  shortcut?: string;
}) {
  return (
    <BaseMenu.Item
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-label outline-none select-none",
        "data-[highlighted]:bg-surface-selected",
        danger ? "text-danger-ink" : "text-ink",
        disabled && "opacity-40",
      )}
    >
      <span className="flex-1">{children}</span>
      {shortcut ? (
        <span className="text-micro text-ink-3">{shortcut}</span>
      ) : null}
    </BaseMenu.Item>
  );
}

export function MenuSeparator() {
  return <BaseMenu.Separator className="my-1 h-px bg-line-soft" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <BaseMenu.GroupLabel className="px-2 py-1 text-micro text-ink-3">
      {children}
    </BaseMenu.GroupLabel>
  );
}
