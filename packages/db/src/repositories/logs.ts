import type { DbHandle } from "../client.ts";

export interface LogEntry {
  id: number;
  taskId: string;
  ts: number;
  kind: string;
  level: string;
  payload: string | null;
}

export class LogRepo {
  constructor(private readonly d: DbHandle) {}

  /** 返回自增 id，即前端增量拉取的游标 */
  async append(
    taskId: string,
    kind: string,
    payload: unknown,
    now = Date.now(),
    level = "info",
  ): Promise<number> {
    const res = this.d.sqlite
      .prepare(
        `INSERT INTO task_logs (task_id, ts, kind, level, payload)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(taskId, now, kind, level, JSON.stringify(payload));
    return Number(res.lastInsertRowid);
  }

  /** 预算估算用：某任务的 result 事件（含 usage），按时间升序。 */
  listResultEvents(
    taskId: string,
  ): Array<{ payload: string | null; ts: number }> {
    const rows = this.d.sqlite
      .prepare(
        `SELECT payload, ts FROM task_logs
          WHERE task_id = ? AND kind = 'result'
          ORDER BY ts ASC`,
      )
      .all(taskId) as Array<{ payload: string | null; ts: number }>;
    return rows.map((row) => ({ payload: row.payload, ts: Number(row.ts) }));
  }

  async since(taskId: string, id = 0, limit = 500): Promise<LogEntry[]> {
    const rows = this.d.sqlite
      .prepare(
        `SELECT * FROM task_logs
          WHERE task_id = ? AND id > ?
          ORDER BY id ASC LIMIT ?`,
      )
      .all(taskId, id, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      taskId: String(r.task_id),
      ts: Number(r.ts),
      kind: String(r.kind),
      level: String(r.level),
      payload: (r.payload as string | null) ?? null,
    }));
  }
}
