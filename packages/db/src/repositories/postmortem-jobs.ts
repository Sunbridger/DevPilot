import type { DbHandle } from "../client.ts";

export type PostmortemJobState = "pending" | "running" | "done" | "failed";

export interface PostmortemJob {
  id: string;
  taskId: string;
  state: PostmortemJobState;
  attempts: number;
  error: string | null;
  leaseUntil: number | null;
  createdAt: number;
  updatedAt: number;
}

const COLUMNS = `id, task_id, state, attempts, error, lease_until, created_at, updated_at`;

function mapRow(row: Record<string, unknown>): PostmortemJob {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    state: String(row.state) as PostmortemJobState,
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

export class PostmortemJobRepo {
  constructor(private readonly d: DbHandle) {}

  /** 每个任务最多一条作业；已存在时不重置状态。 */
  enqueue(taskId: string, now = Date.now()): boolean {
    const res = this.d.sqlite
      .prepare(
        `INSERT INTO postmortem_jobs (id, task_id, state, attempts, created_at, updated_at)
         VALUES (?, ?, 'pending', 0, ?, ?)
         ON CONFLICT(task_id) DO NOTHING`,
      )
      .run(`pm_job_${taskId}`, taskId, now, now);
    return res.changes === 1;
  }

  /**
   * 允许失败作业重试；也允许 done 作业重新生成（文档被用户删除后的唯一路径）。
   * pending/running 保持原状。
   */
  retry(taskId: string, now = Date.now()): boolean {
    const res = this.d.sqlite
      .prepare(
        `UPDATE postmortem_jobs
            SET state = 'pending', error = NULL, lease_until = NULL, updated_at = ?
          WHERE task_id = ? AND state IN ('failed', 'done')`,
      )
      .run(now, taskId);
    return res.changes === 1;
  }

  claimNext(now = Date.now(), leaseMs = 10 * 60_000): PostmortemJob | null {
    const row = this.d.sqlite
      .prepare(
        `UPDATE postmortem_jobs
            SET state = 'running', attempts = attempts + 1,
                lease_until = ?, updated_at = ?
          WHERE id = (
            SELECT id FROM postmortem_jobs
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
        `UPDATE postmortem_jobs
            SET state = 'done', lease_until = NULL, updated_at = ?
          WHERE id = ?`,
      )
      .run(now, id);
  }

  fail(id: string, error: string, now = Date.now()): void {
    this.d.sqlite
      .prepare(
        `UPDATE postmortem_jobs
            SET state = 'failed', error = ?, lease_until = NULL, updated_at = ?
          WHERE id = ?`,
      )
      .run(error, now, id);
  }

  getForTask(taskId: string): PostmortemJob | null {
    const row = this.d.sqlite
      .prepare(`SELECT ${COLUMNS} FROM postmortem_jobs WHERE task_id = ?`)
      .get(taskId) as Record<string, unknown> | undefined;
    return row ? mapRow(row) : null;
  }
}
