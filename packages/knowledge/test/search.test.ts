import { describe, it, expect } from "vitest";
import { openDb } from "@devpilot/db";
import { KnowledgeStore } from "../src/store.ts";
import type { KnowledgeDocInput } from "../src/store.ts";

const NOW = 1_760_000_000_000;

function seed() {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'one', '/tmp/p1', 'main', 0, 0),
             ('p2', 'two', '/tmp/p2', 'main', 0, 0);
  `);
  return d;
}

function doc(overrides: Partial<KnowledgeDocInput> = {}): KnowledgeDocInput {
  return {
    id: "k1",
    projectId: "p1",
    title: "null deref in auth",
    summary: "null deref",
    contentMd: "fixed the null deref in auth",
    kind: "postmortem",
    status: "approved",
    tags: [],
    rootCauseConfidence: "verified",
    ...overrides,
  };
}

describe("knowledge search", () => {
  it("returns only approved documents from the same project", async () => {
    const d = seed();
    const store = new KnowledgeStore(d);

    await store.save(doc(), NOW);
    await store.save(doc({ id: "k2", status: "draft" }), NOW);
    await store.save(doc({ id: "k3", projectId: "p2" }), NOW);

    const hits = await store.search({ projectId: "p1", query: "null deref" });

    expect(hits.map((h) => h.id)).toEqual(["k1"]);
  });

  it("finds documents after an update via the FTS triggers", async () => {
    const d = seed();
    const store = new KnowledgeStore(d);

    await store.save(doc({ id: "k4", title: "unrelated", summary: "nothing", contentMd: "nothing" }), NOW);
    await store.updateContent("k4", "rewritten with a null deref explanation", NOW);

    const hits = await store.search({ projectId: "p1", query: "null deref" });
    expect(hits.map((h) => h.id)).toEqual(["k4"]);
  });
});
