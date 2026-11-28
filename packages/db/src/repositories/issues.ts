import { createHash } from "node:crypto";
import type { NormalizedIssue, StackFrame } from "@devpilot/core";
import type { DbHandle } from "../client.ts";

function hashOf(issue: NormalizedIssue): string {
  return createHash("sha256")
    .update(
      [issue.title, issue.descriptionMd, issue.severity, issue.sourceStatus].join("|"),
    )
    .digest("hex");
}

export function computeIssueId(connectorId: string, externalId: string): string {
  const digest = createHash("sha256")
    .update(`${connectorId}:${externalId}`)
    .digest("hex")
    .slice(0, 16);
  return `iss_${digest}`;
}

export interface IngestReport {
  /** 本轮首次插入的 externalId（顺序与输入一致） */
  inserted: string[];
  updated: string[];
}

export class IssueRepo {
  constructor(private readonly d: DbHandle) {}

  /**
   * issues 与 cursor 必须同一事务：先入库后推进游标，
   * 任一行失败则整批回滚，避免「事件丢了但游标走了」。
   *
   * 冲突时只更新不可编辑字段；title / description / severity / source_url
   * / first_seen_at 保留本地值，避免同步覆盖用户编辑。
   */
  async ingest(
    input: {
      connectorId: string;
      issues: NormalizedIssue[];
      nextCursor?: string;
    },
    now = Date.now(),
  ): Promise<IngestReport> {
    const upsert = this.d.sqlite.prepare(`
      INSERT INTO issues (
        id, connector_id, external_id, fingerprint, title, description_md,
        severity, source_status, source_url, stack_trace, raw, content_hash,
        first_seen_at, last_seen_at, created_at, updated_at,
        issue_number, source_project_slug, release_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(connector_id, external_id) DO UPDATE SET
        release_version  = COALESCE(excluded.release_version, issues.release_version),
        autofix_blocked  = CASE
                             WHEN excluded.release_version IS NOT NULL
                               AND excluded.release_version IS NOT issues.release_version
                             THEN NULL
                             ELSE issues.autofix_blocked
                           END,
        autofix_blocked_at = CASE
                             WHEN excluded.release_version IS NOT NULL
                               AND excluded.release_version IS NOT issues.release_version
                             THEN NULL
                             ELSE issues.autofix_blocked_at
                           END,
        fingerprint      = COALESCE(excluded.fingerprint, issues.fingerprint),
        source_status    = excluded.source_status,
        raw              = excluded.raw,
        content_hash     = excluded.content_hash,
        last_seen_at     = MAX(issues.last_seen_at, excluded.last_seen_at),
        updated_at       = excluded.updated_at,
        source_project_slug = COALESCE(issues.source_project_slug, excluded.source_project_slug),
        stack_trace      = CASE
                             WHEN issues.stack_trace IS NULL
                               OR issues.stack_trace = ''
                               OR issues.stack_trace = '[]'
                             THEN excluded.stack_trace
                             ELSE issues.stack_trace
                           END
    `);

    const setCursor = this.d.sqlite.prepare(
      `UPDATE connectors
          SET cursor = ?, last_error = NULL, attempts = 0
        WHERE id = ?`,
    );

    const exists = this.d.sqlite.prepare(
      "SELECT 1 AS hit FROM issues WHERE connector_id = ? AND external_id = ?",
    );

    const report: IngestReport = { inserted: [], updated: [] };

    const tx = this.d.sqlite.transaction(() => {
      let nextNumber = (
        this.d.sqlite
          .prepare("SELECT COALESCE(MAX(issue_number), 0) + 1 AS n FROM issues")
          .get() as { n: number }
      ).n;

      for (const issue of input.issues) {
        const known = exists.get(input.connectorId, issue.externalId);
        upsert.run(
          computeIssueId(input.connectorId, issue.externalId),
          input.connectorId,
          issue.externalId,
          issue.fingerprint ?? null,
          issue.title,
          issue.descriptionMd,
          issue.severity,
          issue.sourceStatus,
          issue.sourceUrl ?? null,
          issue.stackTrace.length > 0 ? JSON.stringify(issue.stackTrace) : null,
          JSON.stringify(issue.raw ?? null),
          hashOf(issue),
          issue.occurredAt || now,
          issue.occurredAt || now,
          now,
          now,
          known ? null : nextNumber,
          issue.sourceProjectSlug ?? null,
          (issue as NormalizedIssue & { releaseVersion?: string }).releaseVersion ?? null,
        );
        if (known) {
          report.updated.push(issue.externalId);
        } else {
          report.inserted.push(issue.externalId);
          nextNumber += 1;
        }
      }
      if (input.nextCursor !== undefined) {
        setCursor.run(input.nextCursor, input.connectorId);
      }
    });

    tx();
    return report;
  }

  /** 只写堆栈（以及有值时的 fingerprint），不触碰计数 / raw / 描述。 */
  updateStackTrace(
    connectorId: string,
    externalId: string,
    stackTrace: StackFrame[] | unknown,
    fingerprint?: string,
    now = Date.now(),
  ): boolean {
    const result = this.d.sqlite
      .prepare(
        `UPDATE issues
            SET stack_trace = ?, fingerprint = COALESCE(?, fingerprint), updated_at = ?
          WHERE connector_id = ? AND external_id = ?`,
      )
      .run(
        JSON.stringify(stackTrace),
        fingerprint ?? null,
        now,
        connectorId,
        externalId,
      );
    return result.changes > 0;
  }

  /** 实际主键（可能来自接管，和 computeIssueId 的结果不同）。 */
  idFor(connectorId: string, externalId: string): string | null {
    const row = this.d.sqlite
      .prepare(
        "SELECT id FROM issues WHERE connector_id = ? AND external_id = ?",
      )
      .get(connectorId, externalId) as { id: string } | undefined;
    return row?.id ?? null;
  }

  /**
   * 需要（重新）补拉堆栈的 issue：从未拉到、还是旧的扁平 frame 数组，
   * 或是缺少源码上下文的老结构（`contextChecked` 标记之后不再重复拉取）。
   */
  missingStackTrace(
    connectorId: string,
    limit: number,
  ): Array<{ id: string; externalId: string }> {
    const rows = this.d.sqlite
      .prepare(
        `SELECT id, external_id FROM issues
          WHERE connector_id = ?
            AND (
              stack_trace IS NULL
              OR substr(stack_trace, 1, 1) = '['
              OR instr(stack_trace, '"contextChecked"') = 0
            )
          ORDER BY last_seen_at DESC
          LIMIT ?`,
      )
      .all(connectorId, limit) as Array<{ id: string; external_id: string }>;
    return rows.map((row) => ({ id: row.id, externalId: row.external_id }));
  }

  /** 写入 release 版本；版本变化时清空自动修复阻断标记。返回是否发生变化。 */
  setRelease(
    connectorId: string,
    externalId: string,
    version: string | null,
    now = Date.now(),
  ): boolean {
    const current = this.d.sqlite
      .prepare(
        "SELECT id, release_version FROM issues WHERE connector_id = ? AND external_id = ?",
      )
      .get(connectorId, externalId) as
      | { id: string; release_version: string | null }
      | undefined;
    if (!current) return false;
    if ((current.release_version ?? null) === (version ?? null)) return false;

    this.d.sqlite
      .prepare(
        `UPDATE issues
            SET release_version = ?, autofix_blocked = NULL, autofix_blocked_at = NULL,
                updated_at = ?
          WHERE id = ?`,
      )
      .run(version, now, current.id);
    return true;
  }

  setReleaseCommit(issueId: string, commit: string, now = Date.now()): void {
    this.d.sqlite
      .prepare(
        "UPDATE issues SET release_commit = ?, updated_at = ? WHERE id = ?",
      )
      .run(commit, now, issueId);
  }

  /** 仅在尚未阻断时写入；返回 true 表示这是首次阻断（用于汇总通知）。 */
  setBlocked(issueId: string, reason: string, now = Date.now()): boolean {
    const res = this.d.sqlite
      .prepare(
        `UPDATE issues
            SET autofix_blocked = ?, autofix_blocked_at = ?, updated_at = ?
          WHERE id = ? AND autofix_blocked IS NULL`,
      )
      .run(reason, now, now, issueId);
    return res.changes === 1;
  }

  clearBlocked(issueId: string, now = Date.now()): void {
    this.d.sqlite
      .prepare(
        `UPDATE issues
            SET autofix_blocked = NULL, autofix_blocked_at = NULL, updated_at = ?
          WHERE id = ? AND autofix_blocked IS NOT NULL`,
      )
      .run(now, issueId);
  }

  clearBlockedForProject(projectId: string, now = Date.now()): void {
    this.d.sqlite
      .prepare(
        `UPDATE issues
            SET autofix_blocked = NULL, autofix_blocked_at = NULL, updated_at = ?
          WHERE autofix_blocked IS NOT NULL
            AND id IN (
              SELECT issue_id FROM issue_project_bindings WHERE project_id = ?
            )`,
      )
      .run(now, projectId);
  }
}
