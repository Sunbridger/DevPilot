import { ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";
import type { IssueDetail } from "../../lib/types.ts";
import { Markdown } from "../../components/ui/markdown.tsx";
import { Card, CardBody, SectionTitle } from "../../components/ui/card.tsx";

export function IssueOverview({ issue }: { issue: IssueDetail }) {
  const stackTrace = issue.stackTrace;

  return (
    <div className="flex flex-col gap-section">
      <Card>
        <CardBody>
          <SectionTitle className="mb-2">描述</SectionTitle>
          <div className="text-body text-ink-2">
            {issue.descriptionMd.trim() ? (
              <Markdown>{issue.descriptionMd}</Markdown>
            ) : (
              <p className="text-caption text-ink-3">（没有描述）</p>
            )}
          </div>
        </CardBody>
      </Card>

      {hasStackTrace(stackTrace) ? (
        <Card>
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 border-b border-line-soft px-4 py-2.5 text-caption font-medium text-ink-2">
              <ChevronRight className="size-3.5 text-ink-faint transition-transform group-open:rotate-90" />
              堆栈 / 日志
              <button
                type="button"
                className="ml-auto rounded p-1 text-ink-3 hover:bg-surface-hover hover:text-ink"
                onClick={(event) => {
                  event.preventDefault();
                  void navigator.clipboard.writeText(stackTrace);
                  toast.success("已复制堆栈");
                }}
              >
                <Copy className="size-3.5" />
              </button>
            </summary>
            <pre className="max-h-[clamp(240px,45vh,520px)] overflow-auto px-4 py-3 font-mono text-micro leading-5 text-ink-2 whitespace-pre-wrap">
              {formatStack(stackTrace)}
            </pre>
          </details>
        </Card>
      ) : null}
    </div>
  );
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

function formatStack(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map((frame) => {
          const item = frame as Record<string, unknown>;
          const file = item.filename ?? item.file ?? "";
          const line = item.lineno ?? item.line ?? "";
          const fn = item.function ?? item.why ?? "";
          return `${String(fn)}  ${String(file)}:${String(line)}`;
        })
        .join("\n");
    }
  } catch {
    /* 原样展示 */
  }
  return raw;
}
