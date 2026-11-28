-- Project-level autofix: enqueue new issues automatically from a Sentry release commit.

ALTER TABLE projects ADD COLUMN auto_fix INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN auto_fix_require_approval INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN auto_fix_min_confidence TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE projects ADD COLUMN auto_fix_min_severity TEXT NOT NULL DEFAULT 'high';
ALTER TABLE projects ADD COLUMN auto_fix_max_queued INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN auto_fix_daily_budget_cny REAL NOT NULL DEFAULT 20;
ALTER TABLE projects ADD COLUMN auto_fix_enabled_at INTEGER;

ALTER TABLE issues ADD COLUMN release_version TEXT;
ALTER TABLE issues ADD COLUMN release_commit TEXT;
ALTER TABLE issues ADD COLUMN autofix_blocked TEXT;
ALTER TABLE issues ADD COLUMN autofix_blocked_at INTEGER;

ALTER TABLE agent_tasks ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE agent_tasks ADD COLUMN base_commit TEXT;

ALTER TABLE approvals ADD COLUMN decided_by TEXT;

CREATE INDEX IF NOT EXISTS idx_issues_autofix_blocked
  ON issues(autofix_blocked) WHERE autofix_blocked IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_origin_status
  ON agent_tasks(origin, status);
