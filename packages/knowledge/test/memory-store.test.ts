import { describe, it, expect } from "vitest";
import { openDb } from "@devpilot/db";
import { KnowledgeStore } from "../src/store.ts";

const NOW = 1_760_000_000_000;

function seed() {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/p1', 'main', 0, 0);
  `);
  return d;
}

const base = {
  projectId: "p1",
  kind: "postmortem",
  tags: [],
  rootCauseConfidence: "verified" as const,
  status: "approved" as const,
};

describe("memory queries", () => {
  it("keeps topics first and hides superseded postmortems", async () => {
    const store = new KnowledgeStore(seed());
    await store.save(
      { ...base, id: "pm_1", title: "one", summary: "s1", contentMd: "x" },
      NOW,
    );
    await store.save(
      { ...base, id: "pm_2", title: "two", summary: "s2", contentMd: "y" },
      NOW + 1,
    );
    await store.save(
      {
        ...base,
        id: "topic_1",
        kind: "topic",
        title: "auth",
        summary: "auth topic",
        contentMd: "topic",
        sourceIds: ["pm_1", "pm_2"],
        status: "draft",
      },
      NOW + 2,
    );

    expect(store.listMemory("p1").map((d) => d.id)).toEqual(["pm_2", "pm_1"]);
    expect(store.countUnmergedPostmortems("p1")).toBe(2);

    expect(store.approveTopic("topic_1", NOW + 3)).toBe(true);
    expect(store.listMemory("p1").map((d) => d.id)).toEqual(["topic_1"]);
    expect(store.getSources("topic_1")).toEqual([
      { id: "pm_1", title: "one", status: "approved" },
      { id: "pm_2", title: "two", status: "approved" },
    ]);
    expect(store.countUnmergedPostmortems("p1")).toBe(0);
  });

  it("restores sources that a new overlapping topic does not cover", async () => {
    const store = new KnowledgeStore(seed());
    for (const id of ["pm_1", "pm_2", "pm_3", "pm_4"]) {
      await store.save(
        { ...base, id, title: id, summary: "s", contentMd: "c" },
        NOW,
      );
    }
    await store.save(
      {
        ...base,
        id: "topic_1",
        kind: "topic",
        title: "t1",
        summary: "s",
        contentMd: "t1",
        sourceIds: ["pm_1", "pm_2", "pm_3"],
        status: "draft",
      },
      NOW,
    );
    await store.save(
      {
        ...base,
        id: "topic_2",
        kind: "topic",
        title: "t2",
        summary: "s",
        contentMd: "t2",
        sourceIds: ["pm_1", "pm_2", "pm_4"],
        status: "draft",
      },
      NOW,
    );

    store.approveTopic("topic_1", NOW);
    store.approveTopic("topic_2", NOW);

    expect(store.get("topic_1")?.status).toBe("archived");
    expect(store.get("pm_3")?.supersededBy).toBeNull();
    expect(store.get("pm_1")?.supersededBy).toBe("topic_2");
    expect(store.listMemory("p1").map((doc) => doc.id)).toEqual([
      "topic_2",
      "pm_3",
    ]);
  });

  it("prunes deleted sources and archives topics with none left", async () => {
    const store = new KnowledgeStore(seed());
    await store.save(
      {
        ...base,
        id: "topic_1",
        kind: "topic",
        title: "t",
        summary: "s",
        contentMd: "c",
        sourceIds: ["pm_1", "pm_2"],
        status: "approved",
      },
      NOW,
    );

    expect(store.pruneTopicSources(["pm_1"], NOW)).toBe(1);
    expect(store.get("topic_1")?.sourceIds).toEqual(["pm_2"]);

    store.pruneTopicSources(["pm_2"], NOW);
    expect(store.get("topic_1")).toMatchObject({
      status: "archived",
      sourceIds: [],
    });
  });

  it("restores sources when a topic is unmerged", async () => {
    const store = new KnowledgeStore(seed());
    await store.save(
      { ...base, id: "pm_1", title: "one", summary: "s1", contentMd: "x" },
      NOW,
    );
    await store.save(
      {
        ...base,
        id: "topic_1",
        kind: "topic",
        title: "auth",
        summary: "auth topic",
        contentMd: "topic",
        sourceIds: ["pm_1"],
        status: "draft",
      },
      NOW + 1,
    );
    store.approveTopic("topic_1", NOW + 2);

    expect(store.unmergeTopic("topic_1", NOW + 3)).toBe(true);
    expect(store.listMemory("p1").map((d) => d.id)).toEqual(["pm_1"]);
    expect(store.get("topic_1")?.status).toBe("archived");
    expect(store.get("pm_1")?.supersededBy).toBeNull();
  });
});
