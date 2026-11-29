import { BookOpen, CircleDot, FolderKanban, Settings } from "lucide-react";
import {
  issueFilterForTab,
  navActions,
  readStoredIssueTab,
  useRoute,
} from "../../app/navigation.ts";
import { useStats } from "../../lib/queries.ts";
import { cn } from "../../lib/utils.ts";
import { BrandMark } from "./brand.tsx";
import { Tooltip } from "../ui/tooltip.tsx";

export function Rail() {
  const route = useRoute();
  const active =
    route.kind === "issue"
      ? "issues"
      : route.kind === "postmortem"
        ? "postmortems"
        : route.kind;
  const { data: stats } = useStats();
  const pendingReview = stats?.pendingReview ?? 0;

  return (
    <nav className="flex w-16 shrink-0 flex-col items-center gap-1 py-2">
      <div className="mb-2 flex size-12 items-center justify-center">
        <BrandMark size={30} />
      </div>

      <RailItem
        active={active === "issues"}
        label="问题"
        onClick={() =>
          navActions.reset({
            kind: "issues",
            filter: issueFilterForTab(readStoredIssueTab()),
          })
        }
        badge={pendingReview > 0 ? String(pendingReview) : undefined}
        icon={<CircleDot className="size-[18px]" />}
      />
      <RailItem
        active={active === "projects"}
        label="项目"
        onClick={() => navActions.reset({ kind: "projects" })}
        icon={<FolderKanban className="size-[18px]" />}
      />
      <RailItem
        active={active === "postmortems"}
        label="复盘"
        onClick={() => navActions.reset({ kind: "postmortems" })}
        icon={<BookOpen className="size-[18px]" />}
      />

      <div className="flex-1" />

      <RailItem
        active={active === "settings"}
        label="设置"
        onClick={() => navActions.reset({ kind: "settings" })}
        icon={<Settings className="size-[18px]" />}
      />
    </nav>
  );
}

function RailItem({
  label,
  icon,
  active,
  badge,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <Tooltip content={label} side="right">
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={onClick}
        className={cn(
          "group relative flex size-12 flex-col items-center justify-center gap-1 rounded-[10px] text-micro transition-colors",
          active
            ? "bg-accent-soft font-medium text-accent ring-1 ring-accent/20"
            : "text-ink-3 hover:bg-surface-hover hover:text-ink",
        )}
      >
        {icon}
        <span className="max-w-full truncate px-0.5 leading-[14px]">{label}</span>
        {badge ? (
          <span className="absolute top-1 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] leading-none font-medium text-white tabular ring-2 ring-surface">
            {badge}
          </span>
        ) : null}
      </button>
    </Tooltip>
  );
}
