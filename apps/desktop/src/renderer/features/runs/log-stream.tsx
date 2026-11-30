import { useMemo, useRef, useState } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import {
  AlertTriangle,
  ChevronRight,
  Terminal,
  Wrench,
} from "lucide-react";
import type { TaskEvent } from "../../lib/types.ts";
import { truncate } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";
import { AgentMark } from "../../components/ui/agent-mark.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";

/** 只保留 Agent 真正产生的消息、工具调用与错误；状态行不进日志流。 */
export function isAgentLog(event: TaskEvent): boolean {
  return (
    event.kind === "assistant_text" ||
    event.kind === "tool_use" ||
    event.kind === "tool_result" ||
    event.kind === "error"
  );
}

export function agentLogEvents(events: TaskEvent[]): TaskEvent[] {
  return events.filter(isAgentLog);
}

function payloadOf(event: TaskEvent): Record<string, unknown> {
  if (!event.payload) return {};
  try {
    const parsed = JSON.parse(event.payload) as unknown;
    return typeof parsed === "object" && parsed
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { text: event.payload };
  }
}

function toolSummary(input: Record<string, unknown> | undefined): string {
  if (!input) return "";
  for (const key of [
    "file_path",
    "path",
    "command",
    "pattern",
    "query",
    "url",
    "description",
  ]) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) {
      return truncate(value.trim(), 110);
    }
  }
  return truncate(JSON.stringify(input), 110);
}

export function LogStream({
  events,
  framed = true,
}: {
  events: TaskEvent[];
  framed?: boolean;
}) {
  const [follow, setFollow] = useState(true);
  const ref = useRef<VirtuosoHandle>(null);
  const visible = useMemo(() => agentLogEvents(events), [events]);

  if (visible.length === 0) {
    return (
      <EmptyState
        icon={<Terminal className="size-4" />}
        title="等待 Agent 输出"
        description="任务开始后，助手的消息、思考与工具调用会出现在这里。"
        className="py-10"
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-6 items-center justify-end px-1 pb-2">
        <button
          type="button"
          onClick={() => {
            setFollow((value) => !value);
            if (!follow) {
              ref.current?.scrollToIndex({
                index: visible.length - 1,
                behavior: "smooth",
              });
            }
          }}
          className={cn(
            "inline-flex h-6 items-center rounded px-1.5 text-micro",
            follow
              ? "text-ink-3 hover:text-ink"
              : "bg-accent-soft text-accent",
          )}
        >
          {follow ? "暂停跟随" : "跟随最新"}
        </button>
      </div>

      <div
        className={cn(
          "min-h-0 flex-1",
          framed ? "rounded-md border border-line bg-app/60" : "bg-app/40",
        )}
      >
        <Virtuoso
          ref={ref}
          data={visible}
          followOutput={follow ? "smooth" : false}
          increaseViewportBy={300}
          itemContent={(_index, event) => <EventRow event={event} />}
        />
      </div>
    </div>
  );
}

function EventRow({ event }: { event: TaskEvent }) {
  const payload = payloadOf(event);
  const time = new Date(event.ts).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  let body: React.ReactNode = null;

  if (event.kind === "assistant_text") {
    const text = typeof payload.text === "string" ? payload.text : "";
    if (text.trim()) {
      body = (
        <div className="flex gap-2.5 py-2 pl-1">
          <AgentMark size={16} className="mt-0.5" />
          <p className="min-w-0 flex-1 text-[13px] leading-5 whitespace-pre-wrap text-ink-2">
            {text}
          </p>
        </div>
      );
    }
  } else if (event.kind === "tool_use") {
    const name = typeof payload.name === "string" ? payload.name : "工具";
    const input =
      payload.input && typeof payload.input === "object"
        ? (payload.input as Record<string, unknown>)
        : undefined;
    body = (
      <details className="group border-b border-line-soft/70 py-1.5 hover:bg-surface-hover/40">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-caption text-ink-2">
          <ChevronRight className="size-3.5 text-ink-faint transition-transform group-open:rotate-90" />
          <Wrench className="size-3.5 text-ink-3" />
          <span className="font-mono text-micro text-ink">{name}</span>
          <span className="min-w-0 flex-1 truncate font-mono text-micro text-ink-3">
            {toolSummary(input)}
          </span>
        </summary>
        <pre className="mt-1.5 ml-5 max-h-60 overflow-auto rounded bg-surface p-2 font-mono text-micro leading-4 text-ink-3">
          {JSON.stringify(input ?? {}, null, 2)}
        </pre>
      </details>
    );
  } else if (event.kind === "tool_result") {
    const text = typeof payload.text === "string" ? payload.text : "";
    body = (
      <details className="group border-b border-line-soft/70 py-1.5 pl-5 hover:bg-surface-hover/40">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-caption text-ink-3">
          <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
          工具结果（{text.length} 字符）
        </summary>
        <pre className="mt-1.5 max-h-60 overflow-auto rounded bg-surface p-2 font-mono text-micro leading-4 whitespace-pre-wrap text-ink-3">
          {truncate(text, 4000)}
        </pre>
      </details>
    );
  } else if (event.kind === "error") {
    const message =
      typeof payload.message === "string"
        ? payload.message
        : typeof payload.code === "string"
          ? payload.code
          : "未知错误";
    body = (
      <div className="my-1.5 flex items-start gap-2 rounded-md border border-danger/25 bg-danger-soft px-2.5 py-2 text-caption text-danger-ink">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        <span className="whitespace-pre-wrap">{message}</span>
      </div>
    );
  }

  if (!body) return null;
  return (
    <div className="flex gap-2 px-3">
      <span className="w-10 shrink-0 pt-2 text-right font-mono text-micro text-ink-3 tabular select-none">
        {time}
      </span>
      <div className="min-w-0 flex-1">{body}</div>
    </div>
  );
}
