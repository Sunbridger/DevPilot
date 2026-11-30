import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils.ts";
import { IconButton } from "./icon-button.tsx";
import { X } from "lucide-react";

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  width = "560px",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[1px]" />
        <BaseDialog.Popup
          style={{ width }}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] -translate-x-1/2 -translate-y-1/2 flex-col",
            "rounded-dialog border border-line bg-surface shadow-float outline-none",
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-line-soft px-4 py-3">
            <div className="min-w-0">
              <BaseDialog.Title className="text-title-sm font-medium text-ink">
                {title}
              </BaseDialog.Title>
              {description ? (
                <BaseDialog.Description className="mt-0.5 text-caption text-ink-3">
                  {description}
                </BaseDialog.Description>
              ) : null}
            </div>
            <BaseDialog.Close render={<IconButton aria-label="关闭" />}>
              <X className="size-3.5" />
            </BaseDialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-auto px-4 py-4">{children}</div>
          {footer ? (
            <footer className="flex items-center justify-end gap-2 border-t border-line-soft px-4 py-3">
              {footer}
            </footer>
          ) : null}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
