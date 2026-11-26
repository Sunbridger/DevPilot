/**
 * 极薄的 SQLite 封装。
 *
 * Spike 用 Node 内置的 node:sqlite（零原生依赖）。
 * 生产环境会用 better-sqlite3（Electron ABI），但本 Spike 验证的是 SQL 语义与
 * 并发/围栏逻辑，与驱动无关；ABI 属于另一个独立验证项（打包 Spike）。
 *
 * 注意：node:sqlite 的类型定义随 @types/node 版本漂移，这里把它收敛成一个
 * 最小接口，避免 any 扩散到业务逻辑里。
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (path: string) => unknown;
};

export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface Stmt {
  run(...params: unknown[]): RunResult;
  get(...params: unknown[]): any;
  all(...params: unknown[]): any[];
}

export interface Db {
  exec(sql: string): void;
  prepare(sql: string): Stmt;
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_tasks (
  id               TEXT PRIMARY KEY,
  status           TEXT NOT NULL,
  step             TEXT,
  lease_owner      TEXT,
  lease_until      INTEGER,
  lease_generation INTEGER NOT NULL DEFAULT 0,
  version          INTEGER NOT NULL DEFAULT 0,
  updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_step_runs (
  id               TEXT PRIMARY KEY,
  task_id          TEXT NOT NULL,
  step             TEXT NOT NULL,
  attempt          INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('running','done','failed','abandoned')),
  input_hash       TEXT NOT NULL,
  lease_owner      TEXT NOT NULL,
  lease_generation INTEGER NOT NULL,
  started_at       INTEGER NOT NULL,
  finished_at      INTEGER,
  output           TEXT,
  UNIQUE(task_id, step, attempt)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_step_single_running
  ON task_step_runs(task_id, step) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS execution_processes (
  task_id          TEXT PRIMARY KEY,
  worker_id        TEXT NOT NULL,
  lease_generation INTEGER NOT NULL,
  pid              INTEGER NOT NULL,
  process_group_id INTEGER NOT NULL,
  started_at       INTEGER NOT NULL,
  stopped_at       INTEGER
);
`;

export function openDb(file: string): Db {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file) as Db;
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  return db;
}

export function createTask(
  db: Db,
  id: string,
  status = "EXECUTING",
  now = Date.now(),
): void {
  db.prepare(
    "INSERT INTO agent_tasks (id, status, updated_at) VALUES (?, ?, ?)",
  ).run(id, status, now);
}
