import { describe, it, expect } from "vitest";
import { NOW, seededDb } from "./helpers.ts";

describe("task lease", () => {
  it("only one of two acquirers wins", async () => {
    const { tasks } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });

    const a = await tasks.acquireLease("t1", "W-A", 5000, NOW);
    const b = await tasks.acquireLease("t1", "W-B", 5000, NOW);

    expect(a?.generation).toBe(1);
    expect(b).toBeNull();
  });

  it("a restarted worker with the same owner reclaims its lease", async () => {
    const { tasks } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    await tasks.acquireLease("t1", "local-worker", 5000, NOW);

    const again = await tasks.acquireLease("t1", "local-worker", 5000, NOW + 1);
    expect(again).not.toBeNull();
    expect(again?.generation).toBe(2);
  });

  it("expired lease can be taken over, generation increments", async () => {
    const { tasks } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    const a = await tasks.acquireLease("t1", "W-A", 5000, NOW);
    expect(a?.generation).toBe(1);

    const b = await tasks.acquireLease("t1", "W-B", 5000, NOW + 6000);
    expect(b?.generation).toBe(2);
  });

  it("rejects writes from an expired generation", async () => {
    const { tasks } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    await tasks.acquireLease("t1", "W-A", 5000, NOW);
    const current = await tasks.acquireLease("t1", "W-B", 5000, NOW + 6000);
    expect(current?.generation).toBe(2);

    const stale = { owner: "W-A", generation: 1, until: NOW };
    expect(
      await tasks.updateFenced("t1", stale, { status: "VERIFYING" }, NOW + 6000),
    ).toBe(0);

    expect(
      await tasks.updateFenced(
        "t1",
        current!,
        { step: "RUN_TESTS" },
        NOW + 6000,
      ),
    ).toBe(1);
  });

  it("renewal fails after takeover", async () => {
    const { tasks } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    const a = await tasks.acquireLease("t1", "W-A", 5000, NOW);
    await tasks.acquireLease("t1", "W-B", 5000, NOW + 6000);

    expect(await tasks.renewLease("t1", a!, 5000, NOW + 6001)).toBe(false);
  });
});
