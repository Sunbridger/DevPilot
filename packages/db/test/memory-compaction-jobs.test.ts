import { describe, it, expect } from "vitest";
import { openDb, MemoryCompactionJobRepo } from "@devpilot/db";

const NOW = 1_760_000_000_000;

function seed() {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/p1', 'main', 0, 0);
  `);
  return d;
}

describe("memory compaction jobs", () => {
  it("enqueues once per project and claims with a lease", () => {
    const repo = new MemoryCompactionJobRepo(seed());
    expect(repo.enqueue("p1", NOW)).toBe(true);
    expect(repo.enqueue("p1", NOW)).toBe(false);
    const job = repo.claimNext(NOW, 60_000)!;
    expect(job.projectId).toBe("p1");
    expect(job.state).toBe("running");
    expect(job.attempts).toBe(1);
    expect(repo.claimNext(NOW + 1, 60_000)).toBeNull();
    expect(repo.claimNext(NOW + 61_000, 60_000)?.attempts).toBe(2);
  });

  it("records failure and allows a new enqueue after done", () => {
    const repo = new MemoryCompactionJobRepo(seed());
    repo.enqueue("p1", NOW);
    const job = repo.claimNext(NOW)!;
    repo.fail(job.id, "boom", NOW);
    expect(repo.getForProject("p1")).toMatchObject({
      state: "failed",
      error: "boom",
    });
    repo.finish(job.id, NOW);
    expect(repo.getForProject("p1")?.state).toBe("done");
    expect(repo.enqueue("p1", NOW)).toBe(true);
    expect(repo.getForProject("p1")?.state).toBe("pending");
  });
});
