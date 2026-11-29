import type { DbHandle } from "../client.ts";

export type MemoryCompactionJobState = "pending" | "running" | "done" | "failed";

export interface MemoryCompactionJob {
  id: string;
  projectId: string;
  state: MemoryCompactionJobState;
  attempts: number;
  error: string | null;
  leaseUntil: number | null;
  createdAt: number;
  updatedAt: number;
}

const COLUMNS = `id, project_id, state, attempts, error, lease_until, created_at, updated_at`;

function mapRow(row: Record<string, unknown>): MemoryCompactionJob {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    state: String(row.state) as MemoryCompactionJobState,
    attempts: Number(row.attempts),
    error: row.error === null || row.error === undefined ? null : String(row.error),
    leaseUntil:
      row.lease_until === null || row.lease_until === undefined
        ? null
        : Number(row.lease_until),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export class MemoryCompactionJobRepo {
  constructor(private readonly d: DbHandle) {}

  /** pending/running 保持原状；done/failed 可以重新入队。 */
  enqueue(projectId: string, now = Date.now()): boolean {
    const res = this.d.sqlite
      .prepare(
        `INSERT INTO memory_compaction_jobs (id, project_id, state, attempts, created_at, updated_at)
         VALUES (?, ?, 'pending', 0, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           state = 'pending', error = NULL, lease_until = NULL, updated_at = excluded.updated_at
         WHERE state IN ('done', 'failed')`,
      )
      .run(`mc_${projectId}`, projectId, now, now);
    return res.changes === 1;
  }

  claimNext(now = Date.now(), leaseMs = 10 * 60_000): MemoryCompactionJob | null {
    const row = this.d.sqlite
      .prepare(
        `UPDATE memory_compaction_jobs
            SET state = 'running', attempts = attempts + 1,
                lease_until = ?, updated_at = ?
          WHERE id = (
            SELECT id FROM memory_compaction_jobs
             WHERE state = 'pending' OR (state = 'running' AND lease_until < ?)
             ORDER BY created_at LIMIT 1
          )
          RETURNING ${COLUMNS}`,
      )
      .get(now + leaseMs, now, now) as Record<string, unknown> | undefined;
    return row ? mapRow(row) : null;
  }

  finish(id: string, now = Date.now()): void {
    this.d.sqlite
      .prepare(
        `UPDATE memory_compaction_jobs
            SET state = 'done', lease_until = NULL, updated_at = ?
          WHERE id = ?`,
      )
      .run(now, id);
  }

  fail(id: string, error: string, now = Date.now()): void {
    this.d.sqlite
      .prepare(
        `UPDATE memory_compaction_jobs
            SET state = 'failed', error = ?, lease_until = NULL, updated_at = ?
          WHERE id = ?`,
      )
      .run(error, now, id);
  }

  getForProject(projectId: string): MemoryCompactionJob | null {
    const row = this.d.sqlite
      .prepare(`SELECT ${COLUMNS} FROM memory_compaction_jobs WHERE project_id = ?`)
      .get(projectId) as Record<string, unknown> | undefined;
    return row ? mapRow(row) : null;
  }
}
