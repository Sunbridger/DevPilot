import type { NormalizedIssue } from "@devpilot/core";
import type { BaseConnector } from "./base.ts";

export interface SchedulerConnector {
  id: string;
  connector: BaseConnector;
  pollMs: number;
}

export interface IngestInput {
  connectorId: string;
  issues: NormalizedIssue[];
  nextCursor?: string;
}

export interface IngestStore {
  /** 必须在一个事务里完成 issues 与 cursor 的写入 */
  ingest(input: IngestInput): Promise<void>;
}

export interface TickReport {
  ok: Array<{ id: string; fetched: number }>;
  failed: Array<{ id: string; error: string }>;
}

const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000];

export function nextDelay(attempt: number): number {
  return BACKOFF_MS[Math.min(Math.max(attempt, 0), BACKOFF_MS.length - 1)]!;
}

/**
 * 单次轮询：取一页、归一化、交给 store 原子入库。
 * 失败只影响本连接器；cursor 由 store 仅在成功时推进。
 */
export async function runTick(deps: {
  connectors: SchedulerConnector[];
  store: IngestStore;
  now(): number;
}): Promise<TickReport> {
  const report: TickReport = { ok: [], failed: [] };

  for (const { id, connector } of deps.connectors) {
    try {
      const page = await connector.fetchEvents();
      const issues = page.events.map((event) => connector.normalize(event.raw));
      await deps.store.ingest({
        connectorId: id,
        issues,
        nextCursor: page.nextCursor,
      });
      report.ok.push({ id, fetched: issues.length });
    } catch (err) {
      report.failed.push({ id, error: String(err) });
    }
  }

  return report;
}
