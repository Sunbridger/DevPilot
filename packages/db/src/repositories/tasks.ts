import { eq } from "drizzle-orm";
import type { TaskStatus, TaskStep } from "@devpilot/core";
import type { DbHandle } from "../client.ts";
import { agentTasks } from "../schema.ts";

export interface Lease {
  owner: string;
  generation: number;
  until: number;
}

const TERMINAL = "('COMPLETED','FAILED','CANCELLED')";

export class TaskRepo {
  constructor(private readonly d: DbHandle) {}

  async create(
    input: { id: string; issueId: string; projectId: string; status?: TaskStatus },
    now = Date.now(),
  ): Promise<void> {
    this.d.db
      .insert(agentTasks)
      .values({
        id: input.id,
        issueId: input.issueId,
        projectId: input.projectId,
        status: input.status ?? "QUEUED",
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  async get(id: string) {
    return this.d.db.select().from(agentTasks).where(eq(agentTasks.id, id)).get() ?? null;
  }

  /**
   * 单条 UPDATE 完成「判断过期 + 抢占 + 代次递增」。
   * 不要拆成先查后写：两个 Worker 会同时判断成功。
   */
  async acquireLease(
    taskId: string,
    owner: string,
    ttlMs: number,
    now = Date.now(),
  ): Promise<Lease | null> {
    const row = this.d.sqlite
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

  async renewLease(
    taskId: string,
    lease: Lease,
    ttlMs: number,
    now = Date.now(),
  ): Promise<boolean> {
    const res = this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET lease_until = ?, updated_at = ?
          WHERE id = ? AND lease_owner = ? AND lease_generation = ?`,
      )
      .run(now + ttlMs, now, taskId, lease.owner, lease.generation);
    return res.changes === 1;
  }

  async releaseLease(taskId: string, lease: Lease): Promise<void> {
    this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET lease_owner = NULL, lease_until = NULL
          WHERE id = ? AND lease_owner = ? AND lease_generation = ?`,
      )
      .run(taskId, lease.owner, lease.generation);
  }

  async bumpAttempt(taskId: string, lease: Lease, now = Date.now()): Promise<number> {
    const res = this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET attempt = attempt + 1, version = version + 1, updated_at = ?
          WHERE id = ? AND lease_owner = ? AND lease_generation = ?`,
      )
      .run(now, taskId, lease.owner, lease.generation);
    return res.changes;
  }

  async setPlan(taskId: string, lease: Lease, planJson: string, now = Date.now()): Promise<number> {
    const res = this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET plan_json = ?, version = version + 1, updated_at = ?
          WHERE id = ? AND lease_owner = ? AND lease_generation = ?`,
      )
      .run(planJson, now, taskId, lease.owner, lease.generation);
    return res.changes;
  }

  async markStarted(id: string, now = Date.now()): Promise<void> {
    this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET started_at = COALESCE(started_at, ?), updated_at = ?
          WHERE id = ?`,
      )
      .run(now, now, id);
  }

  async markFinished(
    id: string,
    status: TaskStatus,
    now = Date.now(),
  ): Promise<void> {
    this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET status = ?, finished_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(status, now, now, id);
  }

  async addCost(id: string, costUsd: number): Promise<void> {
    if (!Number.isFinite(costUsd) || costUsd <= 0) return;
    this.d.sqlite
      .prepare(`UPDATE agent_tasks SET cost_usd = cost_usd + ? WHERE id = ?`)
      .run(costUsd, id);
  }

  async requestCancel(id: string, now = Date.now()): Promise<boolean> {
    const res = this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET cancel_requested_at = ?, updated_at = ?
          WHERE id = ? AND status NOT IN ${TERMINAL}`,
      )
      .run(now, now, id);
    return res.changes === 1;
  }

  async cancelImmediate(id: string, now = Date.now()): Promise<boolean> {
    const res = this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET status = 'CANCELLED', cancel_requested_at = ?, finished_at = ?, updated_at = ?
          WHERE id = ? AND status IN ('QUEUED', 'PLAN_REVIEW')`,
      )
      .run(now, now, now, id);
    return res.changes === 1;
  }

  async isCancelRequested(id: string): Promise<boolean> {
    const row = this.d.sqlite
      .prepare(
        `SELECT cancel_requested_at FROM agent_tasks WHERE id = ?`,
      )
      .get(id) as { cancel_requested_at: number | null } | undefined;
    return Boolean(row?.cancel_requested_at);
  }

  async updateFenced(
    taskId: string,
    lease: Lease,
    patch: { status?: TaskStatus; step?: TaskStep | null },
    now = Date.now(),
  ): Promise<number> {
    const sets: string[] = [];
    const values: unknown[] = [];
    if (patch.status !== undefined) {
      sets.push("status = ?");
      values.push(patch.status);
    }
    if (patch.step !== undefined) {
      sets.push("step = ?");
      values.push(patch.step);
    }
    if (sets.length === 0) throw new Error("no updatable fields");

    const res = this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET ${sets.join(", ")}, version = version + 1, updated_at = ?
          WHERE id = ? AND lease_owner = ? AND lease_generation = ?`,
      )
      .run(...values, now, taskId, lease.owner, lease.generation);
    return res.changes;
  }
}
