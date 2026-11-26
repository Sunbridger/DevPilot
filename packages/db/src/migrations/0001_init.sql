CREATE TABLE IF NOT EXISTS projects (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  path           TEXT NOT NULL UNIQUE,
  git_url        TEXT,
  default_branch TEXT NOT NULL DEFAULT 'main',
  base_ref       TEXT,
  tech_stack     TEXT NOT NULL DEFAULT '[]',
  commands       TEXT NOT NULL DEFAULT '{}',
  enabled        INTEGER NOT NULL DEFAULT 1,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS connectors (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  name        TEXT NOT NULL,
  config_enc  BLOB NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  cursor      TEXT,
  poll_ms     INTEGER NOT NULL DEFAULT 60000,
  next_run_at INTEGER,
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS issues (
  id               TEXT PRIMARY KEY,
  connector_id     TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  external_id      TEXT NOT NULL,
  fingerprint      TEXT,
  title            TEXT NOT NULL,
  description_md   TEXT NOT NULL,
  severity         TEXT NOT NULL,
  source_status    TEXT NOT NULL DEFAULT 'open',
  local_status     TEXT NOT NULL DEFAULT 'unassigned',
  source_url       TEXT,
  stack_trace      TEXT,
  raw              TEXT NOT NULL DEFAULT '{}',
  content_hash     TEXT NOT NULL,
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at    INTEGER NOT NULL,
  last_seen_at     INTEGER NOT NULL,
  fixed_at         INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  UNIQUE(connector_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_issues_status
  ON issues(source_status, local_status, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS issue_project_bindings (
  issue_id   TEXT PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source     TEXT NOT NULL CHECK (source IN ('manual', 'auto')),
  locked     INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_tasks (
  id               TEXT PRIMARY KEY,
  issue_id         TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status           TEXT NOT NULL,
  step             TEXT,
  version          INTEGER NOT NULL DEFAULT 0,
  plan_json        TEXT,
  plan_session_id  TEXT,
  exec_session_id  TEXT,
  attempt          INTEGER NOT NULL DEFAULT 0,
  max_attempts     INTEGER NOT NULL DEFAULT 2,
  error_code       TEXT,
  error_message    TEXT,
  cost_usd         REAL NOT NULL DEFAULT 0,
  model            TEXT,
  lease_owner      TEXT,
  lease_until      INTEGER,
  lease_generation INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  started_at       INTEGER,
  finished_at      INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON agent_tasks(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS task_step_runs (
  id               TEXT PRIMARY KEY,
  task_id          TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  step             TEXT NOT NULL,
  attempt          INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed', 'abandoned')),
  input_hash       TEXT NOT NULL,
  lease_owner      TEXT NOT NULL,
  lease_generation INTEGER NOT NULL,
  output           TEXT,
  error_code       TEXT,
  error_message    TEXT,
  started_at       INTEGER NOT NULL,
  finished_at      INTEGER,
  UNIQUE(task_id, step, attempt)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_step_single_running
  ON task_step_runs(task_id, step) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS task_logs (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  ts      INTEGER NOT NULL,
  kind    TEXT NOT NULL,
  level   TEXT NOT NULL DEFAULT 'info',
  payload TEXT
);
CREATE INDEX IF NOT EXISTS idx_logs_task_id ON task_logs(task_id, id);

CREATE TABLE IF NOT EXISTS approvals (
  id           TEXT PRIMARY KEY,
  task_id      TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  gate         TEXT NOT NULL CHECK (gate IN ('plan', 'tool')),
  payload_hash TEXT NOT NULL,
  payload      TEXT NOT NULL,
  status       TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  decided_at   INTEGER,
  comment      TEXT
);
CREATE INDEX IF NOT EXISTS idx_approvals_pending ON approvals(status, requested_at DESC);

CREATE TABLE IF NOT EXISTS worktrees (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL UNIQUE REFERENCES agent_tasks(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  branch      TEXT NOT NULL,
  base_commit TEXT NOT NULL,
  status      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  removed_at  INTEGER
);

CREATE TABLE IF NOT EXISTS artifacts (
  id         TEXT PRIMARY KEY,
  task_id    TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  path       TEXT,
  content    TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id                    TEXT PRIMARY KEY,
  issue_id              TEXT REFERENCES issues(id) ON DELETE SET NULL,
  task_id               TEXT REFERENCES agent_tasks(id) ON DELETE SET NULL,
  project_id            TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title                 TEXT NOT NULL,
  kind                  TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'draft',
  content_md            TEXT NOT NULL,
  summary               TEXT,
  tags                  TEXT NOT NULL DEFAULT '[]',
  root_cause_confidence TEXT NOT NULL DEFAULT 'suspected',
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_project_status
  ON knowledge_documents(project_id, status, created_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
  title, summary, content_md,
  content='knowledge_documents', content_rowid='rowid'
);
CREATE TRIGGER IF NOT EXISTS knowledge_ai AFTER INSERT ON knowledge_documents BEGIN
  INSERT INTO knowledge_fts(rowid, title, summary, content_md)
  VALUES (new.rowid, new.title, new.summary, new.content_md);
END;
CREATE TRIGGER IF NOT EXISTS knowledge_ad AFTER DELETE ON knowledge_documents BEGIN
  INSERT INTO knowledge_fts(knowledge_fts, rowid, title, summary, content_md)
  VALUES ('delete', old.rowid, old.title, old.summary, old.content_md);
END;
CREATE TRIGGER IF NOT EXISTS knowledge_au AFTER UPDATE ON knowledge_documents BEGIN
  INSERT INTO knowledge_fts(knowledge_fts, rowid, title, summary, content_md)
  VALUES ('delete', old.rowid, old.title, old.summary, old.content_md);
  INSERT INTO knowledge_fts(rowid, title, summary, content_md)
  VALUES (new.rowid, new.title, new.summary, new.content_md);
END;

CREATE TABLE IF NOT EXISTS connector_runs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  started_at   INTEGER NOT NULL,
  finished_at  INTEGER,
  fetched      INTEGER DEFAULT 0,
  upserted     INTEGER DEFAULT 0,
  error        TEXT
);

CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
