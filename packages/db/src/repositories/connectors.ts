import { randomUUID } from "node:crypto";
import type { DbHandle } from "../client.ts";

export interface ConnectorRecord {
  id: string;
  type: string;
  projectId: string | null;
  name: string;
  config: Record<string, unknown>;
  enabled: boolean;
  cursor: string | null;
  pollMs: number;
  nextRunAt: number | null;
  attempts: number;
  lastError: string | null;
  lastWarning: string | null;
  lastSyncedAt: number | null;
  createdAt: number;
  updatedAt: number | null;
}

interface RawRow {
  id: string;
  type: string;
  project_id: string | null;
  name: string;
  config_enc: Buffer | Uint8Array | string | null;
  enabled: number;
  cursor: string | null;
  poll_ms: number;
  next_run_at: number | null;
  attempts: number;
  last_error: string | null;
  last_warning: string | null;
  last_synced_at: number | null;
  created_at: number;
  updated_at: number | null;
}

const DEFAULT_POLL_MS = 300_000;

function parseConfig(raw: RawRow["config_enc"]): Record<string, unknown> {
  if (!raw) return {};
  const text =
    typeof raw === "string" ? raw : Buffer.from(raw).toString("utf8");
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function mapRow(row: RawRow): ConnectorRecord {
  return {
    id: row.id,
    type: row.type,
    projectId: row.project_id ?? null,
    name: row.name,
    config: parseConfig(row.config_enc),
    enabled: Boolean(row.enabled),
    cursor: row.cursor,
    pollMs: Number(row.poll_ms) || DEFAULT_POLL_MS,
    nextRunAt: row.next_run_at ?? null,
    attempts: Number(row.attempts) || 0,
    lastError: row.last_error,
    lastWarning: row.last_warning,
    lastSyncedAt: row.last_synced_at ?? null,
    createdAt: Number(row.created_at),
    updatedAt: row.updated_at ?? null,
  };
}

export type ConnectorRunResult = {
  nextRunAt: number | null;
  attempts: number;
  lastError: string | null;
  lastWarning: string | null;
  lastSyncedAt: number | null;
};

export class ConnectorRepo {
  constructor(private readonly d: DbHandle) {}

  list(): ConnectorRecord[] {
    const rows = this.d.sqlite
      .prepare("SELECT * FROM connectors ORDER BY created_at ASC")
      .all() as RawRow[];
    return rows.map(mapRow);
  }

  get(id: string): ConnectorRecord | null {
    const row = this.d.sqlite
      .prepare("SELECT * FROM connectors WHERE id = ?")
      .get(id) as RawRow | undefined;
    return row ? mapRow(row) : null;
  }

  getByProject(projectId: string, type = "sentry"): ConnectorRecord | null {
    const row = this.d.sqlite
      .prepare("SELECT * FROM connectors WHERE project_id = ? AND type = ?")
      .get(projectId, type) as RawRow | undefined;
    return row ? mapRow(row) : null;
  }

  /** 到点、启用、且所属项目也启用的 sentry 通道。 */
  due(now = Date.now()): ConnectorRecord[] {
    const rows = this.d.sqlite
      .prepare(
        `SELECT c.* FROM connectors c
           JOIN projects p ON p.id = c.project_id
          WHERE c.enabled = 1
            AND c.type = 'sentry'
            AND p.enabled = 1
            AND (c.next_run_at IS NULL OR c.next_run_at <= ?)
          ORDER BY c.next_run_at IS NOT NULL, c.next_run_at ASC`,
      )
      .all(now) as RawRow[];
    return rows.map(mapRow);
  }

  create(input: {
    type: string;
    name: string;
    projectId?: string | null;
    config: Record<string, unknown>;
    pollMs?: number;
    enabled?: boolean;
  }): ConnectorRecord {
    const id = `con_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = Date.now();
    this.d.sqlite
      .prepare(
        `INSERT INTO connectors
           (id, type, project_id, name, config_enc, enabled, poll_ms, next_run_at, attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        id,
        input.type,
        input.projectId ?? null,
        input.name,
        Buffer.from(JSON.stringify(input.config), "utf8"),
        input.enabled === false ? 0 : 1,
        input.pollMs ?? DEFAULT_POLL_MS,
        now,
        now,
        now,
      );
    return this.get(id)!;
  }

  /** 每个项目每个平台只有一条连接器：存在则更新，不存在则新建。 */
  upsertForProject(input: {
    projectId: string;
    type: string;
    name: string;
    config: Record<string, unknown>;
    pollMs?: number;
    enabled?: boolean;
  }): ConnectorRecord {
    const existing = this.getByProject(input.projectId, input.type);
    if (existing) {
      return this.update(existing.id, {
        name: input.name,
        enabled: input.enabled,
        config: input.config,
        pollMs: input.pollMs,
      });
    }
    return this.create(input);
  }

  update(
    id: string,
    patch: {
      name?: string;
      enabled?: boolean;
      config?: Record<string, unknown>;
      pollMs?: number;
    },
  ): ConnectorRecord {
    const existing = this.get(id);
    if (!existing) throw new Error("CONNECTOR_NOT_FOUND");
    const now = Date.now();
    this.d.sqlite
      .prepare(
        `UPDATE connectors
            SET name = ?, enabled = ?, config_enc = ?, poll_ms = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        patch.name ?? existing.name,
        (patch.enabled ?? existing.enabled) ? 1 : 0,
        Buffer.from(
          JSON.stringify(patch.config ?? existing.config),
          "utf8",
        ),
        patch.pollMs ?? existing.pollMs,
        now,
        id,
      );
    return this.get(id)!;
  }

  setRunResult(id: string, result: ConnectorRunResult): void {
    this.d.sqlite
      .prepare(
        `UPDATE connectors
            SET next_run_at = ?, attempts = ?, last_error = ?, last_warning = ?,
                last_synced_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        result.nextRunAt,
        result.attempts,
        result.lastError,
        result.lastWarning,
        result.lastSyncedAt,
        Date.now(),
        id,
      );
  }

  /** 只允许删除名下没有问题的连接器，避免级联删掉问题。 */
  remove(id: string): void {
    const count = (
      this.d.sqlite
        .prepare("SELECT COUNT(*) AS n FROM issues WHERE connector_id = ?")
        .get(id) as { n: number }
    ).n;
    if (count > 0) throw new Error("CONNECTOR_HAS_ISSUES");
    this.d.sqlite.prepare("DELETE FROM connectors WHERE id = ?").run(id);
  }
}
