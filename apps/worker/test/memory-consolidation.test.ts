import { describe, it, expect } from "vitest";
import { MemoryCompactionJobRepo, openDb } from "@devpilot/db";
import { KnowledgeStore } from "@devpilot/knowledge";
import { createMemoryConsolidationRunner } from "../src/memory-consolidation.ts";

const NOW = 1_760_000_000_000;

function setup(invalid = false) {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/p1', 'main', 0, 0);
  `);
  const store = new KnowledgeStore(d);
  const jobs = new MemoryCompactionJobRepo(d);
  const emitted: Array<Record<string, unknown>> = [];
  const runner = createMemoryConsolidationRunner({
    db: d,
    jobs,
    knowledge: store,
    now: () => NOW,
    emit: (event) => {
      emitted.push(event as unknown as Record<string, unknown>);
    },
    runAgent: async () => ({
      sessionId: "s1",
      subtype: "success",
      costUsd: 0.01,
      structured: invalid
        ? { topics: [{ title: "x", summary: "y", contentMd: "无来源", tags: [], sourceIds: ["pm_1", "pm_2", "pm_3"] }] }
        : {
            topics: [
              {
                title: "登录态",
                summary: "并发刷新",
                contentMd: "来源：标题pm_1、标题pm_2、标题pm_3",
                tags: ["src/auth.ts"],
                sourceIds: ["pm_1", "pm_2", "pm_3"],
              },
            ],
          },
    }),
  });
  return { d, store, jobs, runner, emitted };
}

async function seed(store: KnowledgeStore) {
  for (const id of ["pm_1", "pm_2", "pm_3"]) {
    await store.save(
      {
        id,
        projectId: "p1",
        title: `标题${id}`,
        summary: "摘要",
        contentMd: "内容",
        kind: "postmortem",
        status: "approved",
        tags: ["src/auth.ts"],
        rootCauseConfidence: "verified",
      },
      NOW,
    );
  }
}

describe("memory consolidation runner", () => {
  it("creates topic drafts from at least three postmortems", async () => {
    const { store, jobs, runner, emitted } = setup();
    await seed(store);
    jobs.enqueue("p1", NOW);

    expect(await runner.runOnce()).toBe(true);

    const [topic] = store.list({ projectId: "p1", status: "draft" });
    expect(topic?.title).toBe("登录态");
    expect(topic?.sourceIds).toEqual(["pm_1", "pm_2", "pm_3"]);
    expect(jobs.getForProject("p1")?.state).toBe("done");
    expect(emitted.at(-1)).toMatchObject({ state: "done", topics: 1 });
  });

  it("fails the job when the output does not cite sources", async () => {
    const { store, jobs, runner } = setup(true);
    await seed(store);
    jobs.enqueue("p1", NOW);

    expect(await runner.runOnce()).toBe(true);

    expect(store.list({ projectId: "p1", status: "draft" })).toHaveLength(0);
    expect(jobs.getForProject("p1")?.state).toBe("failed");
  });

  it("does nothing when there are fewer than three sources", async () => {
    const { store, jobs, runner } = setup();
    await store.save(
      {
        id: "pm_1",
        projectId: "p1",
        title: "one",
        summary: "s",
        contentMd: "c",
        kind: "postmortem",
        status: "approved",
        tags: [],
        rootCauseConfidence: "verified",
      },
      NOW,
    );
    jobs.enqueue("p1", NOW);

    expect(await runner.runOnce()).toBe(true);
    expect(jobs.getForProject("p1")?.state).toBe("done");
  });
});
