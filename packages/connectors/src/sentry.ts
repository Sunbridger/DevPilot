import type {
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

function extractFrames(raw: Record<string, any>): StackFrame[] {
  const candidates: unknown[] = [
    raw.stackTrace?.frames,
    raw.entries?.find?.((e: any) => e?.type === "exception")?.data?.values?.[0]
      ?.stacktrace?.frames,
  ];

  for (const candidate of candidates) {
    if (!Array.isArray(candidate) || candidate.length === 0) continue;
    return candidate.map((frame) => ({
      filename: String(frame?.filename ?? frame?.absPath ?? "(unknown)"),
      function: String(frame?.function ?? "(anonymous)"),
      lineNo: Number(frame?.lineNo ?? 0),
    }));
  }
  return [];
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
    // 上游给什么就存什么；绝不本地自增
    occurrenceCount: Number(source.count ?? 0) || 0,
    occurredAt: Number.isFinite(Date.parse(String(source.lastSeen ?? "")))
      ? Date.parse(String(source.lastSeen))
      : 0,
    raw,
  };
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
