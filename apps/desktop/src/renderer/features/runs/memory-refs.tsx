import { useState } from "react";
import { BookOpen, ChevronDown, ChevronUp } from "lucide-react";
import type { TaskEvent } from "../../lib/types.ts";

export interface MemoryRefSnapshot {
  fileName: string;
  title: string;
  summary: string;
  tags: string[];
  kind: "topic" | "postmortem";
  read: boolean;
}

function parseDoc(value: unknown): MemoryRefSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.fileName !== "string" ||
    typeof row.title !== "string" ||
    typeof row.summary !== "string"
  ) {
    return null;
  }
  return {
    fileName: row.fileName,
    title: row.title,
    summary: row.summary,
    tags: Array.isArray(row.tags)
      ? row.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
    kind: row.kind === "topic" ? "topic" : "postmortem",
    read: row.read === true,
  };
}

/** 只读日志里的快照：复盘之后被编辑或删除都不影响这里。 */
export function memoryRefsFromEvents(events: TaskEvent[]): MemoryRefSnapshot[] {
  const latest = [...events]
    .reverse()
    .find((event) => event.kind === "memory_refs");
  if (!latest?.payload) return [];
  try {
    const parsed = JSON.parse(latest.payload) as { docs?: unknown };
    if (!Array.isArray(parsed.docs)) return [];
    return parsed.docs
      .map(parseDoc)
      .filter((doc): doc is MemoryRefSnapshot => doc !== null);
  } catch {
    return [];
  }
}

export function MemoryRefsCard({
  refs,
  embedded = false,
}: {
  refs: MemoryRefSnapshot[];
  embedded?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  if (refs.length === 0) return null;

  const rows = (
    <div className="divide-y divide-line-soft">
      {refs.map((ref) => (
        <div key={ref.fileName} className="px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="rounded border border-line px-1 text-micro text-ink-3">
              {ref.kind === "topic" ? "主题记忆" : "复盘"}
            </span>
            <span
              className={
                ref.read
                  ? "rounded border border-success/25 bg-success-soft px-1 text-micro text-success-ink"
                  : "rounded border border-line px-1 text-micro text-ink-3"
              }
            >
              {ref.read ? "已读取" : "仅索引"}
            </span>
            <span className="text-label font-medium text-ink">{ref.title}</span>
            <span className="font-mono text-micro text-ink-3">
              {ref.fileName}
            </span>
          </div>
          {ref.summary ? (
            <p className="mt-0.5 text-caption leading-5 text-ink-3">
              {ref.summary}
            </p>
          ) : null}
          {ref.tags.length > 0 ? (
            <p className="mt-1 font-mono text-micro text-ink-3">
              涉及：{ref.tags.join("、")}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );

  if (embedded) return rows;

  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface">
      <header className="border-b border-line-soft">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
          className="flex w-full cursor-pointer flex-wrap items-center gap-2 px-4 py-2.5 text-left hover:bg-surface-hover"
        >
          <BookOpen className="size-4 shrink-0 text-ink-3" />
          <span className="text-label font-medium text-ink">参考复盘</span>
          <span className="rounded-full bg-surface-selected px-1.5 text-micro text-ink-3 tabular">
            {refs.length}
          </span>
          <span className="ml-auto min-w-0 truncate text-caption text-ink-3">
            规划时注入的索引；已读取 / 仅索引都保留当时的快照
          </span>
          {collapsed ? (
            <ChevronDown className="size-3.5 shrink-0 text-ink-3" />
          ) : (
            <ChevronUp className="size-3.5 shrink-0 text-ink-3" />
          )}
        </button>
      </header>

      {collapsed ? null : (
        <div className="divide-y divide-line-soft">
          {refs.map((ref) => (
            <div key={ref.fileName} className="px-4 py-3">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="rounded border border-line px-1 text-micro text-ink-3">
                  {ref.kind === "topic" ? "主题记忆" : "复盘"}
                </span>
                <span
                  className={
                    ref.read
                      ? "rounded border border-success/25 bg-success-soft px-1 text-micro text-success-ink"
                      : "rounded border border-line px-1 text-micro text-ink-3"
                  }
                >
                  {ref.read ? "已读取" : "仅索引"}
                </span>
                <span className="text-label font-medium text-ink">
                  {ref.title}
                </span>
                <span className="font-mono text-micro text-ink-3">
                  {ref.fileName}
                </span>
              </div>
              {ref.summary ? (
                <p className="mt-0.5 text-caption leading-5 text-ink-3">
                  {ref.summary}
                </p>
              ) : null}
              {ref.tags.length > 0 ? (
                <p className="mt-1 font-mono text-micro text-ink-3">
                  涉及：{ref.tags.join("、")}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
