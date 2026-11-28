import type { DbHandle } from "../client.ts";

export interface ApprovalRecord {
  id: string;
  taskId: string;
  gate: "plan" | "tool";
  payloadHash: string;
  payload: string;
  status: string;
  requestedAt: number;
  decidedAt: number | null;
  comment: string | null;
  decidedBy: string | null;
}

export class ApprovalRepo {
  constructor(private readonly d: DbHandle) {}

  async create(
    input: {
      id: string;
      taskId: string;
      gate: "plan" | "tool";
      payloadHash: string;
      payload: string;
    },
    now = Date.now(),
  ): Promise<void> {
    this.d.sqlite
      .prepare(
        `INSERT INTO approvals
           (id, task_id, gate, payload_hash, payload, status, requested_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(input.id, input.taskId, input.gate, input.payloadHash, input.payload, now);
  }

  async getPending(taskId: string): Promise<ApprovalRecord | null> {
    const row = this.d.sqlite
      .prepare(
        `SELECT * FROM approvals
          WHERE task_id = ? AND status = 'pending'
          ORDER BY requested_at DESC LIMIT 1`,
      )
      .get(taskId) as Record<string, unknown> | undefined;
    return row ? (toRecord(row) as unknown as ApprovalRecord) : null;
  }

  async get(id: string): Promise<ApprovalRecord | null> {
    const row = this.d.sqlite
      .prepare("SELECT * FROM approvals WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? (toRecord(row) as unknown as ApprovalRecord) : null;
  }

  /** 该任务的全部方案审批记录，按请求时间升序（每轮一次）。 */
  async listForTask(taskId: string): Promise<ApprovalRecord[]> {
    const rows = this.d.sqlite
      .prepare(
        `SELECT * FROM approvals
          WHERE task_id = ? AND gate = 'plan'
          ORDER BY requested_at ASC`,
      )
      .all(taskId) as Array<Record<string, unknown>>;
    return rows.map((row) => toRecord(row) as unknown as ApprovalRecord);
  }

  async decide(
    id: string,
    decision: "approved" | "rejected",
    comment: string | null = null,
    now = Date.now(),
    decidedBy: "human" | "auto" = "human",
  ): Promise<boolean> {
    const res = this.d.sqlite
      .prepare(
        `UPDATE approvals SET status = ?, decided_at = ?, comment = ?, decided_by = ?
          WHERE id = ? AND status = 'pending'`,
      )
      .run(decision, now, comment, decidedBy, id);
    return res.changes === 1;
  }
}

function toRecord(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    taskId: row.task_id,
    gate: row.gate,
    payloadHash: row.payload_hash,
    payload: row.payload,
    status: row.status,
    requestedAt: row.requested_at,
    decidedAt: row.decided_at ?? null,
    comment: row.comment ?? null,
    decidedBy: row.decided_by ?? null,
  };
}
