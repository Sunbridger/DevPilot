ALTER TABLE projects ADD COLUMN auto_summary INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_task_postmortem
  ON knowledge_documents(task_id)
  WHERE task_id IS NOT NULL AND kind = 'postmortem';

CREATE TABLE IF NOT EXISTS postmortem_jobs (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL UNIQUE REFERENCES agent_tasks(id) ON DELETE CASCADE,
  state       TEXT NOT NULL DEFAULT 'pending',
  attempts    INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  lease_until INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pm_jobs_state
  ON postmortem_jobs(state, created_at);
