import { describe, it, expect } from "vitest";
import { openDb } from "@devpilot/db";
import { listProjects, updateProject } from "../src/projects-rpc.ts";

const NOW = 1_760_000_000_000;

function seeded() {
  const db = openDb(":memory:");
  db.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/p1', 'main', 0, 0);
  `);
  return db;
}

describe("projects rpc", () => {
  it("forces worktree mode when autofix is enabled", () => {
    const db = seeded();
    updateProject(db, { id: "p1", autoFix: true, useWorktree: false }, NOW);

    const project = listProjects(db)[0]!;
    expect(project.autoFix).toBe(true);
    expect(project.useWorktree).toBe(true);
    expect(project.autoFixEnabledAt).toBe(NOW);
  });

  it("keeps worktree forced when autofix is already on", () => {
    const db = seeded();
    updateProject(db, { id: "p1", autoFix: true }, NOW);
    updateProject(db, { id: "p1", useWorktree: false }, NOW + 1);

    const project = listProjects(db)[0]!;
    expect(project.autoFix).toBe(true);
    expect(project.useWorktree).toBe(true);
  });

  it("keeps the enabled timestamp on subsequent saves", () => {
    const db = seeded();
    updateProject(db, { id: "p1", autoFix: true }, NOW);
    updateProject(db, { id: "p1", autoFix: true, name: "renamed" }, NOW + 500);

    const project = listProjects(db)[0]!;
    expect(project.autoFixEnabledAt).toBe(NOW);
    expect(project.name).toBe("renamed");
  });

  it("persists autofix limits in CNY", () => {
    const db = seeded();
    updateProject(
      db,
      {
        id: "p1",
        autoFixMinConfidence: "high",
        autoFixMinSeverity: "critical",
        autoFixMaxQueued: 1,
        autoFixDailyBudgetCny: 50,
        autoFixRequireApproval: false,
      },
      NOW,
    );

    const project = listProjects(db)[0]!;
    expect(project.autoFixMinConfidence).toBe("high");
    expect(project.autoFixMinSeverity).toBe("critical");
    expect(project.autoFixMaxQueued).toBe(1);
    expect(project.autoFixDailyBudgetCny).toBe(50);
    expect(project.autoFixRequireApproval).toBe(false);
  });

  it("reports the queued autofix count and today's spend", () => {
    const db = seeded();
    updateProject(db, { id: "p1", autoFix: true }, NOW);
    db.sqlite.exec(`
      INSERT INTO connectors (id, type, name, config_enc, created_at)
        VALUES ('c1', 'sentry', 's', x'00', 0);
      INSERT INTO issues (id, connector_id, external_id, title, description_md,
        severity, source_status, content_hash, first_seen_at, last_seen_at, created_at, updated_at)
        VALUES ('i1','c1','e1','t','d','high','open','h',0,0,0,0);
      INSERT INTO agent_tasks (id, issue_id, project_id, status, origin, cost_usd, created_at, updated_at)
        VALUES ('t1','i1','p1','QUEUED','auto',1,${NOW},${NOW});
    `);

    const project = listProjects(db, NOW)[0]!;
    expect(project.autoFixQueued).toBe(1);
    expect(project.autoFixSpentTodayCny).toBeGreaterThan(0);
  });
});
