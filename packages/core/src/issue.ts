export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type SourceStatus = "open" | "resolved" | "ignored_upstream";

export interface StackFrame {
  filename: string;
  function: string;
  lineNo: number;
  colNo?: number;
  inApp?: boolean;
  /** 当前行源码（Sentry 的 contextLine） */
  contextLine?: string;
  /** 当前行前后的源码片段 */
  context?: Array<{ line: number; code: string }>;
  /** 已尝试从上游拉取源码上下文；旧数据没有该字段，用于补拉 */
  contextChecked?: boolean;
}

export interface IssueException {
  type: string | null;
  value: string | null;
  mechanism: string | null;
  frames: StackFrame[];
}

export interface IssueBreadcrumb {
  category: string | null;
  level: string | null;
  message: string | null;
  timestamp: number | null;
}

export interface IssueStack {
  /** 跟因在前：Sentry 的链式异常数组反向存放 */
  exceptions: IssueException[];
  tags: Record<string, string>;
  breadcrumbs: IssueBreadcrumb[];
  request: { url: string | null; method: string | null } | null;
}

const FRAME_LIMIT = 30;

/** 把结构化堆栈压成给 Agent 看的紧凑文本。 */
export function formatStackForPrompt(raw: string | null): string {
  if (!raw) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw.trim();
  }
  if (Array.isArray(parsed)) {
    return formatFrames(parsed as StackFrame[]);
  }
  const stack = parsed as Partial<IssueStack>;
  if (!Array.isArray(stack.exceptions)) {
    return raw.trim();
  }

  const lines: string[] = [];
  for (const exception of stack.exceptions) {
    lines.push(`${exception.type ?? "Exception"}: ${exception.value ?? ""}`.trim());
    lines.push(indent(formatFrames(exception.frames ?? [])));
  }

  const tags = stack.tags ?? {};
  const tagLine = ["environment", "release", "url", "browser"]
    .filter((key) => tags[key])
    .map((key) => `${key}=${tags[key]}`)
    .join("  ");
  if (tagLine) lines.push(`tags: ${tagLine}`);

  if (stack.breadcrumbs?.length) {
    lines.push("breadcrumbs:");
    for (const crumb of stack.breadcrumbs) {
      lines.push(`  - ${[crumb.category, crumb.message].filter(Boolean).join(" ")}`);
    }
  }
  if (stack.request?.url) {
    lines.push(
      `request: ${stack.request.method ?? ""} ${stack.request.url}`.trim(),
    );
  }
  return lines.join("\n").trim();
}

function formatFrames(frames: StackFrame[]): string {
  return frames
    .slice(0, FRAME_LIMIT)
    .map((frame, index) => {
      const location = `${frame.filename}:${frame.lineNo || "?"}${
        frame.colNo ? `:${frame.colNo}` : ""
      }`;
      const header = `${frame.inApp ? "* " : "  "}${location}  ${frame.function || "?"}`;
      // 源码只给靠前的帧，避免 prompt 被大段代码占满
      const context = index < 10 ? frame.context?.slice(0, 6) : undefined;
      if (!context?.length) return header;
      const body = context
        .map(
          (row) =>
            `      ${row.line === frame.lineNo ? ">" : " "} ${String(row.line).padStart(4)} | ${row.code}`,
        )
        .join("\n");
      return `${header}\n${body}`;
    })
    .join("\n");
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

export interface NormalizedIssue {
  externalId: string;
  fingerprint?: string;
  title: string;
  descriptionMd: string;
  severity: Severity;
  sourceStatus: SourceStatus;
  sourceUrl?: string;
  stackTrace: StackFrame[];
  occurredAt: number;
  /** 上游平台项目标识（如 Sentry 的 project.slug），用于映射到本地项目 */
  sourceProjectSlug?: string;
  /** 上游 release 版本号（Sentry 的 lastRelease.version）；自动修复用它定位 commit */
  releaseVersion?: string;
  raw: unknown;
}
