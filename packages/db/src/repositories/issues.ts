import { createHash } from "node:crypto";
import type { NormalizedIssue } from "@devpilot/core";
import type { DbHandle } from "../client.ts";

function hashOf(issue: NormalizedIssue): string {
  return createHash("sha256")
    .update(
      [issue.title, issue.descriptionMd, issue.severity, issue.sourceStatus].join("|"),
    )
    .digest("hex");
}

function issueId(connectorId: string, externalId: string): string {
  const digest = createHash("sha256")
    .update(`${connectorId}:${externalId}`)
    .digest("hex")
    .slice(0, 16);
  return `iss_${digest}`;
}

export class IssueRepo {
  constructor(private readonly d: DbHandle) {}

  /**
   * issues 与 cursor 必须同一事务：先入库后推进游标，
   * 任一行失败则整批回滚，避免「事件丢了但游标走了」。
   */
  async ingest(
    input: {
      connectorId: string;
      issues: NormalizedIssue[];
      nextCursor?: string;
    },
    now = Date.now(),
  ): Promise<void> {
    const upsert = this.d.sqlite.prepare(`
      INSERT INTO issues (
        id, connector_id, external_id, fingerprint, title, description_md,
        severity, source_status, source_url, stack_trace, raw, content_hash,
        occurrence_count, first_seen_at, last_seen_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(connector_id, external_id) DO UPDATE SET
        fingerprint      = excluded.fingerprint,
        title            = excluded.title,
        description_md   = excluded.description_md,
        severity         = excluded.severity,
        source_status    = excluded.source_status,
        source_url       = excluded.source_url,
        stack_trace      = excluded.stack_trace,
        raw              = excluded.raw,
        content_hash     = excluded.content_hash,
        occurrence_count = excluded.occurrence_count,
        last_seen_at     = excluded.last_seen_at,
        updated_at       = excluded.updated_at
    `);

    const setCursor = this.d.sqlite.prepare(
      `UPDATE connectors
          SET cursor = ?, last_error = NULL, attempts = 0
        WHERE id = ?`,
    );

    const tx = this.d.sqlite.transaction(() => {
      for (const issue of input.issues) {
        upsert.run(
          issueId(input.connectorId, issue.externalId),
          input.connectorId,
          issue.externalId,
          issue.fingerprint ?? null,
          issue.title,
          issue.descriptionMd,
          issue.severity,
          issue.sourceStatus,
          issue.sourceUrl ?? null,
          JSON.stringify(issue.stackTrace),
          JSON.stringify(issue.raw ?? null),
          hashOf(issue),
          issue.occurrenceCount,
          issue.occurredAt || now,
          issue.occurredAt || now,
          now,
          now,
        );
      }
      if (input.nextCursor !== undefined) {
        setCursor.run(input.nextCursor, input.connectorId);
      }
    });

    tx();
  }
}
