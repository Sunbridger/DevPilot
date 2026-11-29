import { describe, it, expect } from "vitest";
import { PostmortemJobRepo, openDb } from "@devpilot/db";
import { KnowledgeStore } from "@devpilot/knowledge";
import { createKnowledgeRpc } from "../src/knowledge-rpc.ts";

const NOW = 1_760_000_000_000;

function setup() {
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
             ('t2', 'i1', 'p1', 'EXECUTING', 0, 0),
             ('t3', 'i1', 'p1', 'COMPLETED', 0, 0);
  `);
  const store = new KnowledgeStore(d);
  const jobs = new PostmortemJobRepo(d);
  let scheduled = 0;
  const refreshed: string[] = [];
  const consolidated: string[] = [];
  const rpc = createKnowledgeRpc({
    db: d,
    store,
    jobs,
    schedule: () => {
      scheduled += 1;
    },
    refresh: (projectId) => {
      refreshed.push(projectId);
    },
    consolidate: (projectId) => {
      consolidated.push(projectId);
    },
    maybeConsolidate: () => {},
    now: () => NOW,
  });
  return {
    d,
    store,
    jobs,
    rpc,
    refreshed,
    consolidated,
    scheduledCount: () => scheduled,
  };
}

describe("knowledge rpc", () => {
  it("queues only completed tasks without a document", async () => {
    const { store, jobs, rpc, scheduledCount } = setup();
    await store.save(
      {
        id: "pm_t3",
        projectId: "p1",
        issueId: "i1",
        taskId: "t3",
        title: "已有",
        summary: "已有",
        contentMd: "已有",
        kind: "postmortem",
        status: "draft",
        tags: [],
        rootCauseConfidence: "suspected",
      },
      NOW,
    );

    expect(await rpc.generate({ taskId: "t2" })).toEqual({ queued: false });
    expect(await rpc.generate({ taskId: "t3" })).toEqual({ queued: false });
    expect(await rpc.generate({ taskId: "t1" })).toEqual({ queued: true });
    expect(jobs.getForTask("t1")?.state).toBe("pending");
    expect(scheduledCount()).toBe(1);
  });

  it("retries a failed job and is idempotent while pending", async () => {
    const { jobs, rpc, scheduledCount } = setup();
    jobs.enqueue("t1", NOW);
    const job = jobs.claimNext(NOW)!;
    jobs.fail(job.id, "boom", NOW);

    expect(await rpc.generate({ taskId: "t1" })).toEqual({ queued: true });
    expect(jobs.getForTask("t1")?.state).toBe("pending");
    expect(await rpc.generate({ taskId: "t1" })).toEqual({ queued: true });
    expect(jobs.getForTask("t1")?.state).toBe("pending");
    expect(scheduledCount()).toBe(1);
  });

  it("regenerates after the document is deleted", async () => {
    const { jobs, rpc } = setup();
    jobs.enqueue("t1", NOW);
    const job = jobs.claimNext(NOW)!;
    jobs.finish(job.id, NOW);

    expect(await rpc.generate({ taskId: "t1" })).toEqual({ queued: true });
    expect(jobs.getForTask("t1")?.state).toBe("pending");
  });

  it("queues manual consolidation and merges an approved topic", async () => {
    const { store, rpc, consolidated } = setup();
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
    await store.save(
      {
        id: "topic_1",
        projectId: "p1",
        title: "topic",
        summary: "summary",
        contentMd: "topic content",
        kind: "topic",
        status: "draft",
        tags: [],
        rootCauseConfidence: "suspected",
        sourceIds: ["pm_1"],
      },
      NOW,
    );

    await rpc.consolidate({ projectId: "p1" });
    expect(consolidated).toEqual(["p1"]);

    expect(await rpc.setStatus({ id: "topic_1", status: "approved" })).toEqual({
      ok: true,
    });
    expect(store.getSources("topic_1")).toHaveLength(1);
    expect(store.get("pm_1")?.supersededBy).toBe("topic_1");
  });

  it("restores sources when a topic is deleted", async () => {
    const { store, rpc } = setup();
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
    await store.save(
      {
        id: "topic_1",
        projectId: "p1",
        title: "topic",
        summary: "summary",
        contentMd: "topic content",
        kind: "topic",
        status: "draft",
        tags: [],
        rootCauseConfidence: "suspected",
        sourceIds: ["pm_1"],
      },
      NOW,
    );
    await rpc.setStatus({ id: "topic_1", status: "approved" });

    expect(await rpc.remove({ id: "topic_1" })).toEqual({ ok: true });
    expect(store.get("pm_1")?.supersededBy).toBeNull();
    expect(store.listMemory("p1").map((doc) => doc.id)).toEqual(["pm_1"]);
  });

  it("creates a manual postmortem", async () => {
    const { store, rpc } = setup();
    const result = await rpc.create({
      projectId: "p1",
      title: "手动复盘",
      summary: "摘要",
      contentMd: "# 手动复盘",
      status: "draft",
    });
    expect(result.id).toMatch(/^pm_manual_/);
    expect(store.get(result.id)).toMatchObject({
      kind: "postmortem",
      status: "draft",
      title: "手动复盘",
    });
  });

  it("returns doc and job state for a task", async () => {
    const { jobs, rpc } = setup();
    jobs.enqueue("t1", NOW);

    expect(await rpc.forTask({ taskId: "t1" })).toMatchObject({
      doc: null,
      job: { state: "pending" },
    });
  });

  it("updates content, flips status, deletes, and refreshes memory", async () => {
    const { store, rpc, refreshed } = setup();
    await store.save(
      {
        id: "pm_t1",
        projectId: "p1",
        issueId: "i1",
        taskId: "t1",
        title: "旧",
        summary: "旧",
        contentMd: "旧",
        kind: "postmortem",
        status: "draft",
        tags: [],
        rootCauseConfidence: "suspected",
      },
      NOW,
    );

    expect(
      await rpc.update({ id: "pm_t1", title: "新", contentMd: "新正文" }),
    ).toEqual({ ok: true });
    expect(store.get("pm_t1")).toMatchObject({
      title: "新",
      contentMd: "新正文",
    });
    expect(await rpc.setStatus({ id: "pm_t1", status: "approved" })).toEqual({
      ok: true,
    });
    expect(await rpc.list({ projectId: "p1", status: "approved" })).toHaveLength(
      1,
    );
    expect(await rpc.remove({ id: "pm_t1" })).toEqual({ ok: true });
    expect(store.get("pm_t1")).toBeNull();
    expect(refreshed).toEqual(["p1", "p1", "p1"]);
  });
});
