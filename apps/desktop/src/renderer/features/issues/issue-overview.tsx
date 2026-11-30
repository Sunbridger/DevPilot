import { ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";
import type { IssueDetail } from "../../lib/types.ts";
import { cn } from "../../lib/utils.ts";
import { Markdown } from "../../components/ui/markdown.tsx";
import { Card, CardBody } from "../../components/ui/card.tsx";

interface FrameLike {
  filename?: unknown;
  file?: unknown;
  lineNo?: unknown;
  lineno?: unknown;
  line?: unknown;
  colNo?: unknown;
  colno?: unknown;
  function?: unknown;
  why?: unknown;
  inApp?: unknown;
  contextLine?: unknown;
  context?: unknown;
}

interface ExceptionLike {
  type?: unknown;
  value?: unknown;
  frames?: unknown;
}

interface StackMeta {
  tags?: Record<string, string>;
  breadcrumbs?: Array<{ category?: string; message?: string }>;
  request?: { url?: string; method?: string };
}

export function IssueOverview({
  issue,
  bare = false,
}: {
  issue: IssueDetail;
  bare?: boolean;
}) {
  const stackTrace = issue.stackTrace;
  const body = (
      <CardBody className="flex flex-col gap-3">
        <div className="max-w-[720px] text-body leading-6 text-ink-2">
          {issue.descriptionMd.trim() ? (
            <Markdown>{issue.descriptionMd}</Markdown>
          ) : (
            <p className="text-caption text-ink-3">（没有描述）</p>
          )}
        </div>

        {hasStackTrace(stackTrace) ? (
          <div className="border-t border-line-soft pt-3">
            <div className="flex items-center gap-2">
              <h4 className="text-caption font-medium text-ink-3">堆栈</h4>
              <button
                type="button"
                className="ml-auto rounded p-1 text-ink-3 hover:bg-surface-hover hover:text-ink"
                onClick={() => {
                  void navigator.clipboard.writeText(stackTrace);
                  toast.success("已复制堆栈");
                }}
                aria-label="复制堆栈"
                title="复制堆栈"
              >
                <Copy className="size-3.5" />
              </button>
            </div>
            <StackTrace raw={stackTrace} />
          </div>
        ) : null}
      </CardBody>
  );
  return bare ? body : <Card>{body}</Card>;
}

function StackTrace({ raw }: { raw: string }) {
  const parsed = parseStack(raw);
  if (!parsed) {
    return (
      <pre className="max-h-[clamp(240px,45vh,520px)] overflow-auto px-4 py-3 font-mono text-micro leading-5 whitespace-pre-wrap text-ink-2">
        {raw}
      </pre>
    );
  }

  return (
    <div className="max-h-[clamp(280px,55vh,720px)] overflow-auto">
      {parsed.exceptions.map((exception, index) => {
        const frames = Array.isArray(exception.frames)
          ? (exception.frames as FrameLike[])
          : [];
        return (
          <div
            key={index}
            className={cn(index > 0 && "border-t border-line-soft")}
          >
            <div className="flex flex-wrap items-baseline gap-x-2 px-4 py-2.5">
              <span className="font-mono text-caption font-medium text-danger-ink">
                {String(exception.type ?? "Exception")}
              </span>
              <span className="text-caption text-ink-2">
                {String(exception.value ?? "")}
              </span>
            </div>
            <ol className="flex flex-col gap-1 px-4 pb-3">
              {frames.map((frame, frameIndex) => (
                <FrameItem
                  key={frameIndex}
                  frame={frame}
                  defaultOpen={
                    frameIndex ===
                    frames.findIndex((item) => frameContext(item).length > 0)
                  }
                />
              ))}
            </ol>
          </div>
        );
      })}
      <StackFooter meta={parsed} />
    </div>
  );
}

function FrameItem({
  frame,
  defaultOpen,
}: {
  frame: FrameLike;
  defaultOpen?: boolean;
}) {
  const filename = String(frame.filename ?? frame.file ?? "(unknown)");
  const line = Number(frame.lineNo ?? frame.lineno ?? frame.line ?? 0);
  const col = frame.colNo ?? frame.colno;
  const fn = String(frame.function ?? frame.why ?? "(anonymous)");
  const location = `${filename}:${line || "?"}${col ? `:${String(col)}` : ""}`;
  const context = frameContext(frame);

  if (context.length === 0) {
    return (
      <li className="flex items-baseline gap-2 rounded-md bg-app/60 px-2.5 py-1.5">
        <span className="w-3 shrink-0 text-center text-micro text-ink-faint">
          {frame.inApp ? "*" : ""}
        </span>
        <span className="font-mono text-micro text-accent">{location}</span>
        <span className="min-w-0 truncate text-micro text-ink-3">{fn}</span>
      </li>
    );
  }

  return (
    <li className="overflow-hidden rounded-md border border-line-soft bg-app/60">
      <details open={defaultOpen} className="group/frame">
        <summary className="flex cursor-pointer list-none items-baseline gap-2 px-2.5 py-1.5 hover:bg-surface-hover/60">
          <ChevronRight className="size-3.5 shrink-0 self-center text-ink-faint transition-transform group-open/frame:rotate-90" />
          <span className="font-mono text-micro text-accent">{location}</span>
          <span className="min-w-0 truncate text-micro text-ink-3">{fn}</span>
          {frame.inApp ? (
            <span className="ml-auto shrink-0 text-micro text-ink-faint">
              应用代码
            </span>
          ) : null}
        </summary>
        <div className="overflow-x-auto border-t border-line-soft bg-surface py-1.5 font-mono text-micro leading-5">
          {context.map((row) => (
            <div
              key={row.line}
              className={cn(
                "flex min-w-max px-2.5",
                row.line === line && "bg-warning-soft",
              )}
            >
              <span className="w-9 shrink-0 pr-3 text-right text-ink-faint tabular select-none">
                {row.line}
              </span>
              <span className="whitespace-pre text-ink-2">
                {row.code || " "}
              </span>
            </div>
          ))}
        </div>
      </details>
    </li>
  );
}

function frameContext(
  frame: FrameLike,
): Array<{ line: number; code: string }> {
  if (Array.isArray(frame.context)) {
    const rows: Array<{ line: number; code: string }> = [];
    for (const row of frame.context) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const lineNo = Number(row[0]);
      if (!Number.isFinite(lineNo)) continue;
      rows.push({ line: lineNo, code: String(row[1] ?? "") });
    }
    if (rows.length > 0) return rows;
  }
  if (typeof frame.contextLine === "string" && frame.contextLine) {
    return [
      {
        line: Number(frame.lineNo ?? frame.lineno ?? frame.line ?? 0),
        code: frame.contextLine,
      },
    ];
  }
  return [];
}

function StackFooter({ meta }: { meta: StackMeta }) {
  const tags = meta.tags ?? {};
  const tagLine = ["environment", "release", "url", "browser"]
    .filter((key) => tags[key])
    .map((key) => `${key}=${tags[key]}`)
    .join("  ");
  const crumbs = Array.isArray(meta.breadcrumbs) ? meta.breadcrumbs : [];
  const request = meta.request;

  if (!tagLine && crumbs.length === 0 && !request?.url) return null;

  return (
    <div className="flex flex-col gap-2 border-t border-line-soft px-4 py-3 text-caption text-ink-3">
      {tagLine ? (
        <p className="break-all">
          <span className="mr-2 text-ink-2">环境</span>
          <span className="font-mono">{tagLine}</span>
        </p>
      ) : null}
      {crumbs.length > 0 ? (
        <div>
          <p className="mb-1 text-ink-2">面包屑</p>
          <ul className="flex flex-col gap-1">
            {crumbs.map((crumb, index) => (
              <li key={index} className="flex gap-2">
                <span className="text-ink-faint">·</span>
                <span className="min-w-0 break-all">
                  {[crumb.category, crumb.message].filter(Boolean).join(" ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {request?.url ? (
        <p className="break-all">
          <span className="mr-2 text-ink-2">请求</span>
          <span className="font-mono">
            {[request.method, request.url].filter(Boolean).join(" ")}
          </span>
        </p>
      ) : null}
    </div>
  );
}

function parseStack(raw: string): (StackMeta & { exceptions: ExceptionLike[] }) | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return { exceptions: [{ frames: parsed }] };
    }
    if (parsed && typeof parsed === "object") {
      const stack = parsed as Record<string, unknown>;
      if (Array.isArray(stack.exceptions)) {
        return {
          exceptions: stack.exceptions as ExceptionLike[],
          tags:
            stack.tags && typeof stack.tags === "object"
              ? (stack.tags as Record<string, string>)
              : undefined,
          breadcrumbs: Array.isArray(stack.breadcrumbs)
            ? (stack.breadcrumbs as StackMeta["breadcrumbs"])
            : undefined,
          request:
            stack.request && typeof stack.request === "object"
              ? (stack.request as StackMeta["request"])
              : undefined,
        };
      }
    }
  } catch {
    /* 原样展示 */
  }
  return null;
}

function hasStackTrace(raw: string | null): raw is string {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "[]" || trimmed === "{}" || trimmed === "null") {
    return false;
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) return parsed.length > 0;
    if (parsed && typeof parsed === "object") {
      return Object.keys(parsed).length > 0;
    }
    return Boolean(parsed);
  } catch {
    return trimmed.length > 0;
  }
}
