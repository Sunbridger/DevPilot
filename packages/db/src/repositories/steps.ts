import type { TaskStep } from "@devpilot/core";
import type { DbHandle } from "../client.ts";
import type { Lease } from "./tasks.ts";

export class StepRepo {
  constructor(private readonly d: DbHandle) {}

  async startStep(
    taskId: string,
    step: TaskStep,
    inputHash: string,
    lease: Lease,
    now = Date.now(),
  ): Promise<string | null> {
    const next = this.d.sqlite
      .prepare(
        `SELECT COALESCE(MAX(attempt), 0) + 1 AS n
           FROM task_step_runs WHERE task_id = ? AND step = ?`,
      )
      .get(taskId, step) as { n: number };

    const id = `run_${taskId}_${step}_${next.n}`;
    try {
      this.d.sqlite
        .prepare(
          `INSERT INTO task_step_runs
             (id, task_id, step, attempt, status, input_hash, lease_owner, lease_generation, started_at)
           VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?)`,
        )
        .run(id, taskId, step, next.n, inputHash, lease.owner, lease.generation, now);
      return id;
    } catch (err) {
      // ux_step_single_running 命中：同一步骤已有别的执行者
      if (String((err as Error).message).includes("UNIQUE")) return null;
      throw err;
    }
  }

  async completeStep(
    runId: string,
    taskId: string,
    lease: Lease,
    output: string,
    now = Date.now(),
  ): Promise<boolean> {
    const res = this.d.sqlite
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

  async abandonStaleRuns(taskId: string, lease: Lease, now = Date.now()): Promise<number> {
    const res = this.d.sqlite
      .prepare(
        `UPDATE task_step_runs
            SET status = 'abandoned', finished_at = ?
          WHERE task_id = ? AND status = 'running' AND lease_generation < ?`,
      )
      .run(now, taskId, lease.generation);
    return res.changes;
  }

  async findReusableRun(
    taskId: string,
    step: TaskStep,
    inputHash: string,
  ): Promise<{ id: string; output: string } | null> {
    const row = this.d.sqlite
      .prepare(
        `SELECT id, output FROM task_step_runs
          WHERE task_id = ? AND step = ? AND status = 'done' AND input_hash = ?
          ORDER BY attempt DESC LIMIT 1`,
      )
      .get(taskId, step, inputHash) as { id: string; output: string } | undefined;
    return row ?? null;
  }

  async getLatestDone(
    taskId: string,
    step: TaskStep,
  ): Promise<{ output: string } | null> {
    const row = this.d.sqlite
      .prepare(
        `SELECT output FROM task_step_runs
          WHERE task_id = ? AND step = ? AND status = 'done'
          ORDER BY attempt DESC LIMIT 1`,
      )
      .get(taskId, step) as { output: string } | undefined;
    return row ?? null;
  }

  async listDone(
    taskId: string,
    step: TaskStep,
  ): Promise<Array<{ attempt: number; output: string }>> {
    return this.d.sqlite
      .prepare(
        `SELECT attempt, output FROM task_step_runs
          WHERE task_id = ? AND step = ? AND status = 'done'
          ORDER BY attempt ASC`,
      )
      .all(taskId, step) as Array<{ attempt: number; output: string }>;
  }

  async findRunning(
    taskId: string,
    step: TaskStep,
  ): Promise<{ id: string; lease_generation: number } | null> {
    const row = this.d.sqlite
      .prepare(
        `SELECT id, lease_generation FROM task_step_runs
          WHERE task_id = ? AND step = ? AND status = 'running'`,
      )
      .get(taskId, step) as
      | { id: string; lease_generation: number }
      | undefined;
    return row ?? null;
  }
}
