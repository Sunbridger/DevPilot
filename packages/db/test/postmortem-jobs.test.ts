import { describe, it, expect } from "vitest";
import { openDb, PostmortemJobRepo, ProjectRepo } from "@devpilot/db";

const NOW = 1_760_000_000_000;

function seed() {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/p1', 'main', 0, 0);
    INSERT INTO connectors (id, type, name, config_enc, created_at)
      VALUES ('c1', 'sentry', 'sentry', x'00', 0);
    INSERT INTO issues
      (id, connector_id, external_id, title, description_md, severity, source_status,
       content_hash, first_seen_at, last_seen_at, created_at, updated_at)
      VALUES ('i1', 'c1', 'e1', 'boom', 'desc', 'high', 'open', 'h1', 0, 0, 0, 0);
    INSERT INTO agent_tasks (id, issue_id, project_id, status, created_at, updated_at)
      VALUES ('t1', 'i1', 'p1', 'COMPLETED', 0, 0),
             ('t2', 'i1', 'p1', 'COMPLETED', 0, 0);
  `);
  return d;
}

describe("postmortem jobs", () => {
  it("enqueues once per task and keeps retry separate", () => {
    const repo = new PostmortemJobRepo(seed());
    expect(repo.enqueue("t1", NOW)).toBe(true);
    expect(repo.enqueue("t1", NOW)).toBe(false);
    expect(repo.getForTask("t1")?.state).toBe("pending");
  });

  it("claims one job, counts attempts, and reclaims a stale running job", () => {
    const repo = new PostmortemJobRepo(seed());
    repo.enqueue("t1", NOW);
    const first = repo.claimNext(NOW, 60_000);
    expect(first?.taskId).toBe("t1");
    expect(first?.state).toBe("running");
    expect(first?.attempts).toBe(1);
    expect(repo.claimNext(NOW + 1, 60_000)).toBeNull();
    const reclaimed = repo.claimNext(NOW + 61_000, 60_000);
    expect(reclaimed?.taskId).toBe("t1");
    expect(reclaimed?.attempts).toBe(2);
  });

  it("retries only failed jobs and cascades on task delete", () => {
    const d = seed();
    const repo = new PostmortemJobRepo(d);
    repo.enqueue("t1", NOW);
    const job = repo.claimNext(NOW)!;
    repo.fail(job.id, "boom", NOW);
    expect(repo.retry("t1", NOW)).toBe(true);
    repo.claimNext(NOW)!;
    expect(repo.retry("t1", NOW)).toBe(false);
    d.sqlite.prepare("DELETE FROM agent_tasks WHERE id = 't1'").run();
    expect(repo.getForTask("t1")).toBeNull();
  });
});

describe("project auto summary flag", () => {
  it("round-trips through ProjectRepo", async () => {
    const d = openDb(":memory:");
    const repo = new ProjectRepo(d);
    await repo.insert({
      id: "p1",
      name: "proj",
      path: "/tmp/p1",
      defaultBranch: "main",
      commands: {},
      autoSummary: true,
      createdAt: NOW,
    });
    expect((await repo.get("p1"))?.autoSummary).toBe(1);
  });
});
