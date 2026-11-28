import { useEffect, useState } from "react";
import {
  Check,
  CircleAlert,
  ClipboardList,
  Flag,
  FlaskConical,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { TaskDetail, TaskEvent } from "../../lib/types.ts";
import { FLOW_STEPS } from "../../lib/labels.ts";
import { money } from "../../lib/format.ts";
import {
  deepSeekCostFromEvents,
  formatCny,
} from "../../lib/deepseek-pricing.ts";
import { hasUsage, usageFromEvents } from "../../lib/usage.ts";
import { cn } from "../../lib/utils.ts";
import { Spinner } from "../../components/ui/spinner.tsx";
import {
  currentStepIndex,
  eventsForStep,
  stepElapsedMs,
  stepState,
} from "./step-model.ts";
import type { RunStepState } from "./step-model.ts";

const STEP_ICONS: Record<string, LucideIcon> = {
  issue: CircleAlert,
  plan: ClipboardList,
  fix: Wrench,
  verify: FlaskConical,
  done: Flag,
};

function nodeTone(state: RunStepState): string {
  if (state === "failed") return "bg-danger-soft text-danger";
  if (state === "current") {
    return "bg-accent-soft text-accent ring-4 ring-accent/10";
  }
  if (state === "done") return "bg-ink text-canvas";
  if (state === "cancelled") {
    return "border border-line bg-app text-ink-faint";
  }
  return "border border-line bg-surface text-ink-faint";
}

function labelTone(state: RunStepState, selected: boolean): string {
  if (state === "failed") return "text-danger";
  if (state === "current") return "text-ink font-medium";
  if (selected) return "text-accent font-medium";
  if (state === "done") return "text-ink-2";
  return "text-ink-faint";
}

function connectorTone(index: number, current: number): string {
  if (index < current) return "bg-ink-faint/40";
  return "bg-line";
}

/** 节点下的紧凑时长，避免中文在多列的等宽行里换行。 */
function shortDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return "<1s";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return seconds % 60 ? `${minutes}m${seconds % 60}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h${minutes % 60}m` : `${hours}h`;
}

export function Stepper({
  task,
  events = [],
  selected,
  onSelect,
  provider,
  model,
  costReliable,
}: {
  task: TaskDetail;
  events?: TaskEvent[];
  selected?: number;
  onSelect?: (index: number) => void;
  provider?: "anthropic" | "custom";
  model?: string | null;
  costReliable?: boolean;
}) {
  const [now, setNow] = useState(Date.now());
  const running =
    task.status === "QUEUED" ||
    task.status === "PREPARING" ||
    task.status === "PLANNING" ||
    task.status === "EXECUTING" ||
    task.status === "VERIFYING";

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const index = currentStepIndex(task, events);
  const eventElapsed = stepElapsedMs(events, now);
  const workerTiming = task.stepTimings ?? [];

  function stepElapsed(i: number): number {
    // 完成步骤由 COLLECT_DIFF 的步骤记录提供，其余用状态区间
    if (i === 4) {
      return (
        workerTiming.find((item) => item.index === 4)?.elapsedMs ??
        eventElapsed[4] ??
        0
      );
    }
    return eventElapsed[i] ?? 0;
  }

  function stepCost(i: number): string | null {
    const stepEvents = eventsForStep(events, i);
    const usage = usageFromEvents(stepEvents);
    if (!hasUsage(usage)) return null;
    if (costReliable) return money(usage.costUsd);
    if (provider === "custom") {
      const estimated = deepSeekCostFromEvents(stepEvents, model ?? null);
      return estimated && estimated.events > 0 ? formatCny(estimated.cny) : null;
    }
    return null;
  }

  function stepMeta(i: number, reachable: boolean): string {
    const elapsed = stepElapsed(i);
    const cost = stepCost(i);
    const parts = [
      elapsed > 0 ? shortDuration(elapsed) : null,
      cost,
    ].filter(Boolean);
    if (parts.length > 0) return parts.join(" · ");
    // 完成步骤通常没有有效的步骤记录，留空避免与选中指示条叠成两条横线
    if (reachable && i !== 4) return "—";
    return "";
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        role="tablist"
        aria-label="修复步骤"
        className="flex items-start overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {FLOW_STEPS.map((step, i) => {
          const state = stepState(task, i, events);
          const reachable = state !== "pending";
          const clickable = reachable && Boolean(onSelect);
          const isSelected = selected === i && reachable;
          const isCurrent = state === "current";
          const Icon = STEP_ICONS[step.key] ?? Flag;
          const last = i === FLOW_STEPS.length - 1;
          return (
            <div
              key={step.key}
              className={cn(
                "flex items-start",
                last ? "shrink-0" : "min-w-0 flex-1",
              )}
            >
              <button
                type="button"
                role="tab"
                disabled={!clickable}
                aria-disabled={!clickable}
                onClick={() => {
                  if (clickable) onSelect?.(i);
                }}
                aria-selected={isSelected}
                aria-current={isSelected ? "step" : undefined}
                title={
                  reachable
                    ? `${i + 1}. ${step.label}`
                    : `${i + 1}. ${step.label}（尚未开始）`
                }
                className={cn(
                  "group flex w-24 shrink-0 flex-col items-center gap-1",
                  clickable ? "cursor-pointer" : "cursor-default",
                )}
              >
                <span
                  className={cn(
                    "relative flex size-7 items-center justify-center rounded-full transition-colors",
                    nodeTone(state),
                    clickable && !isSelected && !isCurrent
                      ? state === "done"
                        ? "group-hover:bg-ink/90"
                        : state === "failed"
                          ? "group-hover:bg-danger-soft"
                          : "group-hover:bg-surface-hover"
                      : null,
                  )}
                >
                  {state === "done" ? (
                    <Check className="size-3.5" strokeWidth={2.2} />
                  ) : (
                    <Icon className="size-3.5" />
                  )}
                  {isCurrent && running ? (
                    <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full border border-line bg-surface">
                      <Spinner className="size-2.5 text-accent" />
                    </span>
                  ) : null}
                </span>
                <span
                  className={cn(
                    "truncate text-caption transition-colors",
                    labelTone(state, isSelected),
                  )}
                >
                  {step.label}
                </span>
                <span className="h-4 w-full truncate text-center font-mono text-caption text-ink-faint tabular">
                  {stepMeta(i, reachable)}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    "h-0.5 w-6 rounded-full transition-colors",
                    isSelected ? "bg-accent" : "bg-transparent",
                  )}
                />
              </button>

              {last ? null : (
                <span
                  aria-hidden
                  className={cn(
                    "mt-3.5 h-px min-w-4 flex-1",
                    connectorTone(i, index),
                  )}
                />
              )}
            </div>
          );
        })}
      </div>

      {task.attempt > 0 || task.errorCode ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-3">
          {task.attempt > 0 ? (
            <span className="tabular">第 {task.attempt + 1} 次尝试</span>
          ) : null}
          {task.errorCode ? (
            <span className="text-danger">{task.errorCode}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
