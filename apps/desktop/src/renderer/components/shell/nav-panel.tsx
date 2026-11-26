import { useState } from "react";
import { Activity, Bell, Cpu, Info, Palette } from "lucide-react";
import { navActions, useRoute } from "../../app/navigation.ts";
import { cn } from "../../lib/utils.ts";

export function NavPanel() {
  const route = useRoute();
  const [width, setWidth] = useState(() => {
    const stored = Number(localStorage.getItem("devpilot.nav.width"));
    return Number.isFinite(stored) && stored >= 220 ? stored : 264;
  });

  function startResize(event: React.PointerEvent) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    let latest = width;
    const move = (e: PointerEvent) => {
      latest = Math.min(340, Math.max(220, startWidth + e.clientX - startX));
      setWidth(latest);
    };
    const up = () => {
      localStorage.setItem("devpilot.nav.width", String(latest));
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <aside
      style={{ width }}
      className="relative flex shrink-0 flex-col border-r border-line bg-app"
    >
      <div className="flex h-11 items-center px-3">
        <h2 className="text-label font-semibold text-ink">设置</h2>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <SectionLabel>设置</SectionLabel>
        <div className="flex flex-col gap-px">
          {[
            ["notifications", "系统通知", Bell],
            ["model", "模型", Cpu],
            ["appearance", "外观", Palette],
            ["stats", "运行统计", Activity],
            ["about", "关于", Info],
          ].map(([key, label, Icon]) => (
            <NavRow
              key={key as string}
              active={
                (route.kind === "settings"
                  ? route.section ?? "notifications"
                  : "notifications") === key
              }
              onClick={() =>
                navActions.replace({
                  kind: "settings",
                  section: key as string,
                })
              }
              icon={<Icon className="size-3.5" />}
              label={label as string}
            />
          ))}
        </div>
      </div>

      <div
        onPointerDown={startResize}
        className="absolute top-0 right-0 h-full w-1 cursor-col-resize hover:bg-accent/20"
      />
    </aside>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-2 pt-2 pb-1 text-micro font-medium tracking-wide text-ink-3">
      {children}
    </p>
  );
}

function NavRow({
  icon,
  label,
  count,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  count?: number;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-label transition-colors",
        active
          ? "bg-accent-soft font-medium text-accent [&_svg]:text-accent"
          : "text-ink-2 hover:bg-surface-hover hover:text-ink [&_svg]:text-ink-3",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined ? (
        <span className="tabular text-micro text-ink-3">{count}</span>
      ) : null}
    </button>
  );
}
