import { useEffect, useState } from "react";
import { Check, Minus, X } from "lucide-react";
import type { TaskEvent, TaskSummary } from "../../lib/types.ts";
import { FLOW_STEPS, TASK_LABEL } from "../../lib/labels.ts";
import { duration } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";
import { Spinner } from "../../components/ui/spinner.tsx";
import { currentStepIndex, stepState } from "./step-model.ts";

export function Stepper({
  task,
  events = [],
  selected,
  onSelect,
}: {
  task: TaskSummary;
  events?: TaskEvent[];
  selected?: number;
  onSelect?: (index: number) => void;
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
  const elapsed =
    task.startedAt && !task.finishedAt ? now - task.startedAt : null;

  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="tablist"
        aria-label="修复步骤"
        className="flex flex-wrap gap-1 rounded-control border border-line bg-canvas p-1"
      >
        {FLOW_STEPS.map((step, i) => {
          const state = stepState(task, i, events);
          const isSelected = selected === i;
          return (
            <button
              key={step.key}
              type="button"
              role="tab"
              onClick={() => onSelect?.(i)}
              aria-selected={isSelected}
              aria-current={isSelected ? "step" : undefined}
              title={`${i + 1}. ${step.label}`}
              className={cn(
                "flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-micro transition-colors",
                isSelected
                  ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                  : state === "done"
                    ? "border-transparent bg-success-soft/60 text-success"
                    : state === "failed"
                      ? "border-transparent bg-danger-soft/70 text-danger"
                      : state === "cancelled"
                        ? "border-transparent text-ink-faint"
                        : state === "current"
                          ? "border-transparent bg-surface-hover font-medium text-ink"
                          : "border-transparent text-ink-3",
                onSelect && !isSelected
                  ? "cursor-pointer hover:bg-surface-hover"
                  : onSelect
                    ? "cursor-pointer"
                    : "cursor-default",
              )}
            >
              <span className="flex size-3.5 shrink-0 items-center justify-center tabular">
                {state === "failed" ? (
                  <X className="size-3.5" />
                ) : state === "done" ? (
                  <Check className="size-3.5" />
                ) : state === "current" ? (
                  running ? (
                    <Spinner className="size-3" />
                  ) : (
                    <span className="size-1.5 rounded-full bg-current" />
                  )
                ) : state === "cancelled" ? (
                  <Minus className="size-3.5" />
                ) : (
                  <span className="font-mono text-[10px] opacity-70">{i + 1}</span>
                )}
              </span>
              <span className="truncate">{step.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-micro text-ink-3">
        <span className="font-medium text-ink-2">{TASK_LABEL[task.status]}</span>
        {elapsed ? <span>已运行 {duration(elapsed)}</span> : null}
        {task.finishedAt && task.startedAt ? (
          <span>耗时 {duration(task.finishedAt - task.startedAt)}</span>
        ) : null}
        {task.attempt > 0 ? <span>第 {task.attempt + 1} 次尝试</span> : null}
        {task.errorCode ? (
          <span className="text-danger">{task.errorCode}</span>
        ) : null}
        <span className="ml-auto text-ink-faint">
          {index >= 0 ? `当前：${FLOW_STEPS[index]?.label ?? ""}` : null}
        </span>
      </div>
    </div>
  );
}
