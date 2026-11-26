export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type SourceStatus = "open" | "resolved" | "ignored_upstream";

export interface StackFrame {
  filename: string;
  function: string;
  lineNo: number;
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
  occurrenceCount: number;
  occurredAt: number;
  raw: unknown;
}
