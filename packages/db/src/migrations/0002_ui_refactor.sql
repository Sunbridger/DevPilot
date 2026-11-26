-- UI refactor: human issue numbers, archive, cancellation, inbox, manual source.

ALTER TABLE issues ADD COLUMN issue_number INTEGER;
ALTER TABLE issues ADD COLUMN archived_at INTEGER;

-- Existing rows get a stable number from rowid; new rows are assigned
-- MAX(issue_number) + 1 inside the insert transaction.
UPDATE issues SET issue_number = rowid WHERE issue_number IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_issues_number
  ON issues(issue_number) WHERE issue_number IS NOT NULL;

ALTER TABLE agent_tasks ADD COLUMN cancel_requested_at INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS ux_active_task_per_issue
  ON agent_tasks(issue_id)
  WHERE status NOT IN ('COMPLETED', 'FAILED', 'CANCELLED');

CREATE TABLE IF NOT EXISTS inbox_items (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('plan_review', 'completed', 'failed')),
  task_id    TEXT REFERENCES agent_tasks(id) ON DELETE CASCADE,
  issue_id   TEXT REFERENCES issues(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT,
  read_at    INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inbox_unread
  ON inbox_items(read_at, created_at DESC);

-- Manual issues need a connector row because issues.connector_id is NOT NULL.
INSERT OR IGNORE INTO connectors
  (id, type, name, config_enc, enabled, poll_ms, created_at)
  VALUES ('manual', 'manual', '手工录入', x'00', 0, 0, 0);

INSERT OR IGNORE INTO app_settings (key, value) VALUES
  ('notify.enabled', 'true'),
  ('notify.plan_review', 'true'),
  ('notify.completed', 'true'),
  ('notify.failed', 'true'),
  ('demo_seeded', '0');
