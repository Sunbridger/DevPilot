import { openDb } from "../src/client.ts";
import { TaskRepo } from "../src/repositories/tasks.ts";
import { StepRepo } from "../src/repositories/steps.ts";

export const NOW = 1_760_000_000_000;

export function seededDb() {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/proj-p1', 'main', 0, 0);
    INSERT INTO connectors (id, type, name, config_enc, enabled, created_at)
      VALUES ('c1', 'sentry', 'sentry', x'00', 0, 0);
    INSERT INTO issues
      (id, connector_id, external_id, title, description_md, severity, source_status,
       content_hash, first_seen_at, last_seen_at, created_at, updated_at)
      VALUES
      ('i1', 'c1', 'e1', 'boom', 'desc', 'high', 'open', 'h1', 0, 0, 0, 0),
      ('i2', 'c1', 'e2', 'bang', 'desc', 'low',  'open', 'h2', 0, 0, 0, 0);
  `);
  return {
    handle: d,
    sqlite: d.sqlite,
    db: d.db,
    tasks: new TaskRepo(d),
    steps: new StepRepo(d),
  };
}
