import type { NormalizedIssue } from "@devpilot/core";

export type ConnectorType = "sentry";

export interface SourceEvent {
  externalId: string;
  kind: "issue.created" | "issue.updated";
  occurredAt: number;
  raw: unknown;
}

export interface FetchResult {
  events: SourceEvent[];
  /** 只有在本页全部成功处理后，下游才允许推进到这里 */
  nextCursor?: string;
}

export interface BaseConnector {
  readonly type: ConnectorType;
  fetchEvents(cursor?: string): Promise<FetchResult>;
  normalize(raw: unknown): NormalizedIssue;
}

export type { NormalizedIssue };
