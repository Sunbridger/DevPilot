import { ArrowLeft, ArrowRight, Plus, Search } from "lucide-react";
import { navActions, routeTitle, useNav } from "../../app/navigation.ts";
import { useShellActions } from "../../app/shell-context.tsx";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Tooltip } from "../ui/tooltip.tsx";
import { Kbd } from "../ui/kbd.tsx";

export function TitleBar() {
  const nav = useNav();
  const { openCommand, openCreateIssue } = useShellActions();
  const canBack = nav.index > 0;
  const canForward = nav.index < nav.history.length - 1;

  return (
    <header className="drag-region flex h-10 shrink-0 items-stretch border-b border-line bg-app pl-[76px]">
      <div className="no-drag flex items-center gap-0.5 pr-2">
        <Tooltip content="后退  ⌘[" side="bottom">
          <IconButton
            aria-label="后退"
            disabled={!canBack}
            onClick={() => navActions.back()}
          >
            <ArrowLeft className="size-4" />
          </IconButton>
        </Tooltip>
        <Tooltip content="前进  ⌘]" side="bottom">
          <IconButton
            aria-label="前进"
            disabled={!canForward}
            onClick={() => navActions.forward()}
          >
            <ArrowRight className="size-4" />
          </IconButton>
        </Tooltip>
      </div>

      <div className="no-drag flex min-w-0 flex-1 items-center px-2">
        <span className="truncate text-caption font-medium text-ink-2">
          {routeTitle(nav.route)}
        </span>
      </div>

      <div className="no-drag flex items-center gap-2 pr-3">
        <button
          type="button"
          onClick={openCommand}
          className="flex h-8 w-72 items-center gap-2 rounded-md border border-line bg-surface px-3 text-caption text-ink-3 transition-colors hover:bg-surface-hover hover:text-ink"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="flex-1 truncate text-left">搜索问题、项目或执行动作…</span>
          <Kbd>⌘K</Kbd>
        </button>
        <Button
          variant="primary"
          size="sm"
          className="h-8"
          onClick={() => openCreateIssue()}
        >
          <Plus className="size-3.5" />
          新建问题
        </Button>
      </div>
    </header>
  );
}
