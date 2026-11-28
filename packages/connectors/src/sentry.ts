import type {
  IssueBreadcrumb,
  IssueException,
  IssueStack,
  NormalizedIssue,
  Severity,
  SourceStatus,
  StackFrame,
} from "@devpilot/core";
import type { BaseConnector, FetchResult } from "./base.ts";

export const MAX_DESCRIPTION = 20_000;
export const MAX_FRAMES = 50;

const LEVELS: Record<string, Severity> = {
  fatal: "critical",
  error: "high",
  warning: "medium",
  info: "low",
  debug: "info",
};

function mapStatus(status: unknown): SourceStatus {
  const s = String(status ?? "");
  if (s === "resolved") return "resolved";
  if (s === "ignored" || s === "muted") return "ignored_upstream";
  return "open";
}

function contextOf(frame: any): Array<{ line: number; code: string }> | undefined {
  if (!Array.isArray(frame?.context)) return undefined;
  const rows: Array<{ line: number; code: string }> = [];
  for (const row of frame.context) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const line = Number(row[0]);
    if (!Number.isFinite(line)) continue;
    rows.push({ line, code: String(row[1] ?? "").slice(0, 300) });
  }
  return rows.length > 0 ? rows.slice(0, 11) : undefined;
}

function toFrame(frame: any): StackFrame {
  const contextLine =
    typeof frame?.contextLine === "string" && frame.contextLine
      ? frame.contextLine.slice(0, 300)
      : undefined;
  return {
    filename: String(frame?.filename ?? frame?.absPath ?? "(unknown)"),
    function: String(frame?.function ?? "(anonymous)"),
    lineNo: Number(frame?.lineNo ?? 0),
    colNo: frame?.colNo === undefined || frame?.colNo === null
      ? undefined
      : Number(frame.colNo),
    inApp: Boolean(frame?.inApp),
    contextLine,
    context: contextOf(frame),
    contextChecked: true,
  };
}

function framesOfValue(value: any): StackFrame[] {
  const frames = value?.stacktrace?.frames;
  if (!Array.isArray(frames) || frames.length === 0) return [];
  return frames.slice(0, MAX_FRAMES).map(toFrame);
}

function extractFrames(raw: Record<string, any>): StackFrame[] {
  const candidates: unknown[] = [
    raw.stackTrace?.frames,
    raw.entries?.find?.((e: any) => e?.type === "exception")?.data?.values?.[0]
      ?.stacktrace?.frames,
  ];

  for (const candidate of candidates) {
    if (!Array.isArray(candidate) || candidate.length === 0) continue;
    return candidate.map(toFrame);
  }
  return [];
}

/**
 * 把 latest event 压成结构化堆栈。
 * 链式异常在 Sentry 里是 [包装异常, 根因]，反向后根因排在最前。
 */
export function stackFromEvent(event: unknown): IssueStack {
  const ev = (event ?? {}) as Record<string, any>;
  const values: any[] =
    ev.entries?.find?.((entry: any) => entry?.type === "exception")?.data
      ?.values ?? [];

  const exceptions: IssueException[] = [...values].reverse().map((value) => ({
    type: value?.type ? String(value.type) : null,
    value: value?.value === undefined || value?.value === null
      ? null
      : String(value.value),
    mechanism: value?.mechanism?.type ? String(value.mechanism.type) : null,
    frames: framesOfValue(value),
  }));

  const tags: Record<string, string> = {};
  for (const tag of Array.isArray(ev.tags) ? ev.tags : []) {
    if (!tag?.key) continue;
    tags[String(tag.key)] = String(tag.value ?? "");
  }

  const crumbValues: any[] =
    ev.entries?.find?.((entry: any) => entry?.type === "breadcrumbs")?.data
      ?.values ?? [];
  const breadcrumbs: IssueBreadcrumb[] = crumbValues.slice(-20).map((crumb) => {
    const at = Date.parse(String(crumb?.timestamp ?? ""));
    const message = crumb?.message
      ? String(crumb.message)
      : crumb?.data
        ? JSON.stringify(crumb.data).slice(0, 200)
        : null;
    return {
      category: crumb?.category ? String(crumb.category) : null,
      level: crumb?.level ? String(crumb.level) : null,
      message,
      timestamp: Number.isFinite(at) ? at : null,
    };
  });

  const request = ev.entries?.find?.((entry: any) => entry?.type === "request")
    ?.data;

  return {
    exceptions,
    tags,
    breadcrumbs,
    request: request
      ? {
          url: request.url ? String(request.url) : null,
          method: request.method ? String(request.method) : null,
        }
      : null,
  };
}

function buildDescription(raw: Record<string, any>, frames: StackFrame[]): string {
  const parts = [
    raw.culprit ? `Culprit: ${raw.culprit}` : "",
    raw.metadata?.value ? `Message: ${raw.metadata.value}` : "",
    frames.length > 0
      ? `Top frames:\n${frames
          .slice(0, 10)
          .map((f) => `- ${f.filename}:${f.lineNo} ${f.function}`)
          .join("\n")}`
      : "",
  ].filter(Boolean);

  const text = parts.join("\n\n");
  return text.length > MAX_DESCRIPTION
    ? `${text.slice(0, MAX_DESCRIPTION)}\n\n…(truncated)`
    : text;
}

/** 从 issue 的 latest event 里取根因异常的 frames（兼容旧调用）。 */
export function framesFromEvent(event: unknown): StackFrame[] {
  return stackFromEvent(event).exceptions[0]?.frames ?? [];
}

/** Sentry 的 issue 对象没有 fingerprint，只有事件的 fingerprints 数组。 */
export function fingerprintFromEvent(event: unknown): string | undefined {
  const source = (event ?? {}) as Record<string, any>;
  const list = source.fingerprints;
  return Array.isArray(list) && list.length > 0 ? String(list[0]) : undefined;
}

export function normalizeSentryIssue(raw: unknown): NormalizedIssue {
  const source = (raw ?? {}) as Record<string, any>;
  const frames = extractFrames(source).slice(0, MAX_FRAMES);

  return {
    externalId: String(source.id ?? source.shortId ?? "unknown"),
    fingerprint: source.fingerprint ? String(source.fingerprint) : undefined,
    title: String(
      source.title ?? source.metadata?.value ?? source.culprit ?? "(untitled)",
    ),
    descriptionMd: buildDescription(source, frames),
    severity: LEVELS[String(source.level ?? "")] ?? "medium",
    sourceStatus: mapStatus(source.status),
    sourceUrl: source.permalink ? String(source.permalink) : undefined,
    stackTrace: frames,
    occurredAt: Number.isFinite(Date.parse(String(source.lastSeen ?? "")))
      ? Date.parse(String(source.lastSeen))
      : 0,
    sourceProjectSlug: source.project?.slug ? String(source.project.slug) : undefined,
    releaseVersion: source.lastRelease?.version
      ? String(source.lastRelease.version)
      : undefined,
    raw,
  };
}

/**
 * latest event 的 release。
 * Sentry 事件接口返回的是对象（{ version, lastCommit... }），旧版/其他序列化可能是字符串；
 * 都没有时退回 tags 里的 release。
 */
export function releaseFromEvent(event: unknown): string | null {
  const ev = event as Record<string, any> | null;
  if (!ev) return null;

  const release = ev.release;
  if (typeof release === "string" && release.trim().length > 0) return release;
  if (release && typeof release === "object") {
    const version = release.version ?? release.shortVersion;
    if (typeof version === "string" && version.trim().length > 0) return version;
  }

  const tag = Array.isArray(ev.tags)
    ? ev.tags.find((item: any) => item?.key === "release")
    : null;
  return typeof tag?.value === "string" && tag.value.trim().length > 0
    ? tag.value
    : null;
}

/** 传输层由调用方注入，便于测试与替换（REST / 代理 / mock） */
export interface SentryClient {
  listIssues(cursor?: string): Promise<{ issues: unknown[]; nextCursor?: string }>;
}

export class SentryConnector implements BaseConnector {
  readonly type = "sentry" as const;

  constructor(private readonly client: SentryClient) {}

  async fetchEvents(cursor?: string): Promise<FetchResult> {
    const page = await this.client.listIssues(cursor);
    const events = page.issues.map((raw) => {
      const normalized = normalizeSentryIssue(raw);
      return {
        externalId: normalized.externalId,
        kind: "issue.created" as const,
        occurredAt: normalized.occurredAt,
        raw,
      };
    });
    // 分页由 client 负责：它只在全部页成功后返回 nextCursor
    return { events, nextCursor: page.nextCursor };
  }

  normalize(raw: unknown): NormalizedIssue {
    return normalizeSentryIssue(raw);
  }
}
