-- Sentry connector: config/status columns, issue source project, non-fatal warnings.

ALTER TABLE connectors ADD COLUMN updated_at INTEGER;
ALTER TABLE connectors ADD COLUMN last_synced_at INTEGER;
ALTER TABLE connectors ADD COLUMN last_warning TEXT;

ALTER TABLE issues ADD COLUMN source_project_slug TEXT;

-- Demo connector has no usable config; keep it disabled so the scheduler skips it.
UPDATE connectors SET enabled = 0 WHERE id = 'c1';
