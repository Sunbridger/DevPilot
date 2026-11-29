import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import type { TaskEvent } from "../../lib/types.ts";

const PHASE_LABEL: Record<string, string> = {
  plan: "规划提示词",
  execute: "执行提示词",
  summary: "复盘提示词",
};

interface PromptEntry {
  phase: string;
  cwd: string | null;
  prompt: string;
}

function promptsFromEvents(events: TaskEvent[]): PromptEntry[] {
  const entries: PromptEntry[] = [];
  for (const event of events) {
    if (event.kind !== "prompt" || !event.payload) continue;
    try {
      const parsed = JSON.parse(event.payload) as {
        phase?: unknown;
        cwd?: unknown;
        prompt?: unknown;
      };
      if (typeof parsed.prompt !== "string") continue;
      entries.push({
        phase: typeof parsed.phase === "string" ? parsed.phase : "unknown",
        cwd: typeof parsed.cwd === "string" ? parsed.cwd : null,
        prompt: parsed.prompt,
      });
    } catch {
      /* 旧数据或损坏日志直接忽略 */
    }
  }
  return entries;
}

export function PromptLogs({ events }: { events: TaskEvent[] }) {
  const entries = promptsFromEvents(events);
  if (entries.length === 0) return null;

  return (
    <section className="overflow-hidden rounded-control border border-line-soft">
      <div className="flex h-9 items-center gap-2 px-3">
        <span className="text-caption font-medium text-ink-2">模型提示词</span>
        <span className="font-mono text-caption text-ink-3 tabular">
          {entries.length} 条
        </span>
      </div>
      <div className="divide-y divide-line-soft border-t border-line-soft">
        {entries.map((entry, index) => (
          <PromptRow key={`${entry.phase}:${index}`} entry={entry} />
        ))}
      </div>
    </section>
  );
}

function PromptRow({ entry }: { entry: PromptEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-hover"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-ink-3 transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="shrink-0 text-caption font-medium text-ink-2">
          {PHASE_LABEL[entry.phase] ?? entry.phase}
        </span>
        <span className="min-w-0 truncate font-mono text-micro text-ink-3">
          {entry.cwd ?? ""}
        </span>
        <span className="ml-auto shrink-0 font-mono text-micro text-ink-3 tabular">
          {entry.prompt.length} 字符
        </span>
      </button>
      {open ? (
        <pre className="max-h-[360px] overflow-auto border-t border-line-soft bg-app px-3 py-2 font-mono text-micro whitespace-pre-wrap text-ink-2">
          {entry.prompt}
        </pre>
      ) : null}
    </div>
  );
}
