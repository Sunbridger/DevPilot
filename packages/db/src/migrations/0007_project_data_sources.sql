-- Data sources are configured per project: one connector per (project, type).

ALTER TABLE connectors ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS ux_connector_project_type
  ON connectors(project_id, type)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_connector_project
  ON connectors(project_id);
