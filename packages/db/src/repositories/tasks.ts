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
    input: {
      id: string;
      issueId: string;
      projectId: string;
      status?: TaskStatus;
      origin?: "manual" | "auto";
      baseCommit?: string | null;
      maxAttempts?: number;
    },
    now = Date.now(),
  ): Promise<void> {
    this.d.db
      .insert(agentTasks)
      .values({
        id: input.id,
        issueId: input.issueId,
        projectId: input.projectId,
        status: input.status ?? "QUEUED",
        origin: input.origin ?? "manual",
        baseCommit: input.baseCommit ?? null,
        ...(input.maxAttempts !== undefined
          ? { maxAttempts: input.maxAttempts }
          : {}),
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
            AND (lease_until IS NULL OR lease_until < ? OR lease_owner = ?)
          RETURNING lease_generation`,
      )
      .get(owner, now + ttlMs, now, taskId, now, owner) as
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

  /** 记录实际工作树的基线 commit（手工任务创建 worktree 后才确定）。 */
  async setBaseCommit(
    id: string,
    commit: string,
    now = Date.now(),
  ): Promise<void> {
    this.d.sqlite
      .prepare(
        "UPDATE agent_tasks SET base_commit = COALESCE(base_commit, ?), updated_at = ? WHERE id = ?",
      )
      .run(commit, now, id);
  }

  setMerge(
    id: string,
    input: { commit: string; branch: string; at: number },
  ): void {
    this.d.sqlite
      .prepare(
        `UPDATE agent_tasks
            SET merged_at = ?, merge_commit = ?, merged_branch = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(input.at, input.commit, input.branch, input.at, id);
  }

  countNonTerminal(projectId: string, origin?: "manual" | "auto"): number {
    const row = (
      origin
        ? this.d.sqlite
            .prepare(
              `SELECT COUNT(*) AS n FROM agent_tasks
                WHERE project_id = ? AND origin = ? AND status NOT IN ${TERMINAL}`,
            )
            .get(projectId, origin)
        : this.d.sqlite
            .prepare(
              `SELECT COUNT(*) AS n FROM agent_tasks
                WHERE project_id = ? AND status NOT IN ${TERMINAL}`,
            )
            .get(projectId)
    ) as { n: number };
    return row.n;
  }

  /** 当日自动任务的成本输入：模型 + 累计 USD，预算按事件估算或汇率折算。 */
  listAutoCreatedSince(
    projectId: string,
    since: number,
  ): Array<{ id: string; model: string | null; costUsd: number }> {
    const rows = this.d.sqlite
      .prepare(
        `SELECT id, model, cost_usd FROM agent_tasks
          WHERE project_id = ? AND origin = 'auto' AND created_at >= ?`,
      )
      .all(projectId, since) as Array<{
      id: string;
      model: string | null;
      cost_usd: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      model: row.model ?? null,
      costUsd: Number(row.cost_usd) || 0,
    }));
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
