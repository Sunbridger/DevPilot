ALTER TABLE knowledge_documents ADD COLUMN source_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE knowledge_documents ADD COLUMN superseded_by TEXT;
ALTER TABLE knowledge_documents ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS memory_compaction_jobs (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  state       TEXT NOT NULL DEFAULT 'pending',
  attempts    INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  lease_until INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mc_jobs_state
  ON memory_compaction_jobs(state, created_at);
