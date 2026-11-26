/**
 * 任务租约 + 执行代次（Fencing Token）+ 步骤执行记录的语义实现。
 *
 * 三条不变量：
 *  1. acquire 只在「无租约 / 已过期」时成功，并递增 generation。
 *  2. renew 只校验 owner + generation，不递增 generation。
 *  3. 任何业务写入（任务状态、步骤结果）都必须带 owner + generation，
 *     写入 0 行即代表自己是旧执行者，必须立刻放弃。
 *
 * 注意 SQLite 的一条关键性质：单条 UPDATE 是原子的。不要写成
 * 「先 SELECT 判断是否过期，再 UPDATE」，两个 Worker 会同时判断成功。
 */
import type { Db } from "./db.ts";

export interface Lease {
  owner: string;
  generation: number;
  until: number;
}

const TERMINAL = "('COMPLETED','FAILED','CANCELLED')";

export function acquireLease(
  db: Db,
  taskId: string,
  owner: string,
  ttlMs: number,
  now = Date.now(),
): Lease | null {
  const row = db
    .prepare(
      `UPDATE agent_tasks
          SET lease_owner = ?, lease_until = ?, lease_generation = lease_generation + 1,
              version = version + 1, updated_at = ?
        WHERE id = ?
          AND status NOT IN ${TERMINAL}
          AND (lease_until IS NULL OR lease_until < ?)
        RETURNING lease_generation`,
    )
    .get(owner, now + ttlMs, now, taskId, now) as
    | { lease_generation: number }
    | undefined;

  if (!row) return null;
  return { owner, generation: row.lease_generation, until: now + ttlMs };
}

export function renewLease(
  db: Db,
  taskId: string,
  lease: Lease,
  ttlMs: number,
  now = Date.now(),
): boolean {
  const res = db
    .prepare(
      `UPDATE agent_tasks
          SET lease_until = ?, updated_at = ?
        WHERE id = ? AND lease_owner = ? AND lease_generation = ?`,
    )
    .run(now + ttlMs, now, taskId, lease.owner, lease.generation);
  return res.changes === 1;
}

const TASK_FIELDS = new Set(["status", "step"]);

export function fencedTaskUpdate(
  db: Db,
  taskId: string,
  lease: Lease,
  fields: { status?: string; step?: string | null },
  now = Date.now(),
): number {
  const keys = Object.keys(fields).filter((k) => TASK_FIELDS.has(k));
  if (keys.length === 0) throw new Error("no updatable fields");
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  const values = keys.map((k) => (fields as Record<string, unknown>)[k]);
  const res = db
    .prepare(
      `UPDATE agent_tasks
          SET ${sets}, version = version + 1, updated_at = ?
        WHERE id = ? AND lease_owner = ? AND lease_generation = ?`,
    )
    .run(...values, now, taskId, lease.owner, lease.generation);
  return res.changes;
}

/** 接管的 Worker 在拿到新 generation 之后调用：作废所有旧代次的 running 记录 */
export function abandonStaleRuns(
  db: Db,
  taskId: string,
  lease: Lease,
  now = Date.now(),
): number {
  const res = db
    .prepare(
      `UPDATE task_step_runs
          SET status = 'abandoned', finished_at = ?
        WHERE task_id = ? AND status = 'running' AND lease_generation <> ?`,
    )
    .run(now, taskId, lease.generation);
  return res.changes;
}

export function startStep(
  db: Db,
  taskId: string,
  step: string,
  inputHash: string,
  lease: Lease,
  now = Date.now(),
): string | null {
  const next = db
    .prepare(
      `SELECT COALESCE(MAX(attempt), 0) + 1 AS n
         FROM task_step_runs WHERE task_id = ? AND step = ?`,
    )
    .get(taskId, step) as { n: number };

  const id = `run_${taskId}_${step}_${next.n}`;
  try {
    db.prepare(
      `INSERT INTO task_step_runs
         (id, task_id, step, attempt, status, input_hash, lease_owner, lease_generation, started_at)
       VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?)`,
    ).run(
      id,
      taskId,
      step,
      next.n,
      inputHash,
      lease.owner,
      lease.generation,
      now,
    );
    return id;
  } catch {
    // 唯一索引 ux_step_single_running 命中：同一 task+step 已有别的 running
    return null;
  }
}

export function completeStep(
  db: Db,
  runId: string,
  taskId: string,
  lease: Lease,
  output: string,
  now = Date.now(),
): boolean {
  const res = db
    .prepare(
      `UPDATE task_step_runs
          SET status = 'done', output = ?, finished_at = ?
        WHERE id = ? AND task_id = ?
          AND lease_owner = ? AND lease_generation = ?
          AND status = 'running'`,
    )
    .run(output, now, runId, taskId, lease.owner, lease.generation);
  return res.changes === 1;
}

export function findReusableRun(
  db: Db,
  taskId: string,
  step: string,
  inputHash: string,
): { id: string; output: string } | null {
  const row = db
    .prepare(
      `SELECT id, output FROM task_step_runs
        WHERE task_id = ? AND step = ? AND status = 'done' AND input_hash = ?
        ORDER BY attempt DESC LIMIT 1`,
    )
    .get(taskId, step, inputHash) as { id: string; output: string } | undefined;
  return row ?? null;
}

export function findRunning(
  db: Db,
  taskId: string,
  step: string,
): { id: string; lease_generation: number } | null {
  const row = db
    .prepare(
      `SELECT id, lease_generation FROM task_step_runs
        WHERE task_id = ? AND step = ? AND status = 'running'`,
    )
    .get(taskId, step) as
    | { id: string; lease_generation: number }
    | undefined;
  return row ?? null;
}
