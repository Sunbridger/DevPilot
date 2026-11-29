import { describe, it, expect } from "vitest";
import { openDb } from "@devpilot/db";
import { KnowledgeStore } from "../src/store.ts";

const NOW = 1_760_000_000_000;

function seed() {
  const d = openDb(":memory:");
  d.sqlite.exec(`
    INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
      VALUES ('p1', 'one', '/tmp/p1', 'main', 0, 0);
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

const base = {
  projectId: "p1",
  issueId: "i1",
  taskId: "t1",
  kind: "postmortem",
  tags: ["src/a.ts"],
  rootCauseConfidence: "verified" as const,
};

describe("knowledge store", () => {
  it("reads by id and task, lists with filters", async () => {
    const store = new KnowledgeStore(seed());
    await store.save(
      { ...base, id: "k1", title: "a", summary: "sa", contentMd: "x", status: "approved" },
      NOW,
    );
    await store.save(
      {
        ...base,
        id: "k2",
        taskId: "t2",
        title: "b",
        summary: "sb",
        contentMd: "y",
        status: "draft",
      },
      NOW + 1,
    );

    expect(store.get("k1")?.tags).toEqual(["src/a.ts"]);
    expect(store.forTask("t1")?.id).toBe("k1");
    expect(store.list({ projectId: "p1" }).map((row) => row.id)).toEqual([
      "k2",
      "k1",
    ]);
    expect(
      store.list({ projectId: "p1", status: "draft" }).map((row) => row.id),
    ).toEqual(["k2"]);
    expect(store.list({ projectId: "p1" })[0]?.projectName).toBe("one");
    expect(store.listApproved("p1").map((row) => row.id)).toEqual(["k1"]);
  });

  it("updates fields, flips status, and deletes", async () => {
    const store = new KnowledgeStore(seed());
    await store.save(
      { ...base, id: "k1", title: "a", summary: "", contentMd: "x", status: "draft" },
      NOW,
    );

    expect(
      store.updateDoc(
        "k1",
        { title: "edited", summary: "s", contentMd: "z", tags: ["src/b.ts"] },
        NOW,
      ),
    ).toBe(true);
    expect(store.get("k1")).toMatchObject({
      title: "edited",
      contentMd: "z",
      tags: ["src/b.ts"],
    });
    expect(store.setStatus("k1", "approved", NOW)).toBe(true);
    expect(store.listApproved("p1")).toHaveLength(1);
    expect(store.delete("k1")).toBe(true);
    expect(store.get("k1")).toBeNull();
  });
});
