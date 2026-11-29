import { describe, it, expect } from "vitest";
import { NOW, seededDb } from "./helpers.ts";

describe("task step runs", () => {
  it("cannot start two running runs for the same step", async () => {
    const { tasks, steps } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    const lease = await tasks.acquireLease("t1", "W-A", 5000, NOW);

    const first = await steps.startStep("t1", "RUN_TESTS", "h1", lease!, NOW);
    const second = await steps.startStep("t1", "RUN_TESTS", "h1", lease!, NOW);

    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });

  it("a stale lease cannot complete a step", async () => {
    const { tasks, steps } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    const l1 = await tasks.acquireLease("t1", "W-A", 5000, NOW);
    const runId = await steps.startStep("t1", "RUN_TESTS", "h1", l1!, NOW);
    await tasks.acquireLease("t1", "W-B", 5000, NOW + 6000);
    await steps.abandonStaleRuns(
      "t1",
      { owner: "W-B", generation: 2, until: NOW + 11_000 },
      NOW + 6000,
    );

    expect(
      await steps.completeStep(runId!, "t1", l1!, "{}", NOW + 6001),
    ).toBe(false);
  });

  it("findReusableRun matches only identical input hash", async () => {
    const { tasks, steps } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    const lease = await tasks.acquireLease("t1", "W-A", 5000, NOW);
    const runId = await steps.startStep("t1", "RUN_TESTS", "hash-A", lease!, NOW);
    await steps.completeStep(runId!, "t1", lease!, '{"ok":true}', NOW);

    expect(await steps.findReusableRun("t1", "RUN_TESTS", "hash-A")).not.toBeNull();
    expect(await steps.findReusableRun("t1", "RUN_TESTS", "hash-B")).toBeNull();
  });

  it("does not abandon runs from a newer generation", async () => {
    const { tasks, steps } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    const l1 = await tasks.acquireLease("t1", "W-A", 5000, NOW);
    await steps.startStep("t1", "RUN_TESTS", "h1", l1!, NOW);

    // 用旧代次去清理，不能误伤仍有效的更新代次
    const stale = { owner: "W-OLD", generation: 0, until: NOW };
    expect(await steps.abandonStaleRuns("t1", stale, NOW)).toBe(0);
    expect(await steps.findRunning("t1", "RUN_TESTS")).not.toBeNull();
  });

  it("lists only done runs in attempt order", async () => {
    const { tasks, steps } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    const lease = await tasks.acquireLease("t1", "W-A", 50_000, NOW);

    const first = await steps.startStep("t1", "VERIFY_TESTS", "h1", lease!, NOW);
    await steps.completeStep(first!, "t1", lease!, '{"exitCode":1}', NOW);
    const second = await steps.startStep("t1", "VERIFY_TESTS", "h1", lease!, NOW);
    await steps.completeStep(second!, "t1", lease!, '{"exitCode":0}', NOW);
    await steps.startStep("t1", "VERIFY_TESTS", "h1", lease!, NOW);

    expect(await steps.listDone("t1", "VERIFY_TESTS")).toEqual([
      { attempt: 1, output: '{"exitCode":1}' },
      { attempt: 2, output: '{"exitCode":0}' },
    ]);
  });

  it("abandons runs from older generations", async () => {
    const { tasks, steps } = seededDb();
    await tasks.create({ id: "t1", issueId: "i1", projectId: "p1" });
    const l1 = await tasks.acquireLease("t1", "W-A", 5000, NOW);
    await steps.startStep("t1", "RUN_TESTS", "h1", l1!, NOW);

    const l2 = await tasks.acquireLease("t1", "W-B", 5000, NOW + 6000);
    expect(await steps.abandonStaleRuns("t1", l2!, NOW + 6000)).toBe(1);
    expect(await steps.findRunning("t1", "RUN_TESTS")).toBeNull();
  });
});
