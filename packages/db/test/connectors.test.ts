import { describe, expect, it } from "vitest";
import { seededDb } from "./helpers.ts";
import { ConnectorRepo } from "../src/repositories/connectors.ts";

const CONFIG = {
  baseUrl: "https://de.sentry.io",
  orgSlug: "org1",
  projectSlug: "web",
  token: "sntryu_test",
};

describe("connector repo", () => {
  it("creates, reads and updates a project connector", () => {
    const { sqlite, handle } = seededDb();
    sqlite.exec(
      `INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
       VALUES ('p2', 'web', '/tmp/p2', 'main', 0, 0)`,
    );
    const repo = new ConnectorRepo(handle);

    const created = repo.create({
      type: "sentry",
      projectId: "p2",
      name: "Sentry",
      config: CONFIG,
      pollMs: 300_000,
    });
    expect(created.projectId).toBe("p2");
    expect(created.config).toMatchObject(CONFIG);
    expect(repo.getByProject("p2")).toMatchObject({ id: created.id });

    const updated = repo.update(created.id, {
      name: "Sentry 2",
      enabled: false,
    });
    expect(updated.name).toBe("Sentry 2");
    expect(updated.enabled).toBe(false);
    expect(updated.config).toMatchObject(CONFIG);
  });

  it("upserts one connector per project", () => {
    const { sqlite, handle } = seededDb();
    sqlite.exec(
      `INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
       VALUES ('p2', 'web', '/tmp/p2', 'main', 0, 0)`,
    );
    const repo = new ConnectorRepo(handle);

    const first = repo.upsertForProject({
      projectId: "p2",
      type: "sentry",
      name: "Sentry",
      config: CONFIG,
    });
    const second = repo.upsertForProject({
      projectId: "p2",
      type: "sentry",
      name: "Sentry",
      config: { ...CONFIG, projectSlug: "web2" },
    });

    expect(second.id).toBe(first.id);
    expect(second.config.projectSlug).toBe("web2");
    expect(repo.list().filter((row) => row.projectId === "p2")).toHaveLength(1);
  });

  it("only schedules connectors whose project is enabled and due", () => {
    const { sqlite, handle } = seededDb();
    sqlite.exec(
      `INSERT INTO projects (id, name, path, default_branch, enabled, created_at, updated_at)
       VALUES ('p2', 'web', '/tmp/p2', 'main', 1, 0, 0),
              ('p3', 'off', '/tmp/p3', 'main', 0, 0, 0)`,
    );
    const repo = new ConnectorRepo(handle);

    const due = repo.create({
      type: "sentry",
      projectId: "p2",
      name: "due",
      config: CONFIG,
    });
    const disabled = repo.create({
      type: "sentry",
      projectId: "p3",
      name: "project disabled",
      config: CONFIG,
    });

    const ids = repo.due(Date.now()).map((row) => row.id);
    expect(ids).toContain(due.id);
    expect(ids).not.toContain(disabled.id);
    expect(ids).not.toContain("c1");
    expect(ids).toHaveLength(1);
  });

  it("refuses to delete a connector that still owns issues", () => {
    const { sqlite, handle } = seededDb();
    sqlite.exec(
      `INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
       VALUES ('p2', 'web', '/tmp/p2', 'main', 0, 0)`,
    );
    const repo = new ConnectorRepo(handle);

    expect(() => repo.remove("c1")).toThrow("CONNECTOR_HAS_ISSUES");

    const empty = repo.create({
      type: "sentry",
      projectId: "p2",
      name: "empty",
      config: CONFIG,
    });
    repo.remove(empty.id);
    expect(repo.get(empty.id)).toBeNull();
  });

  it("records run results", () => {
    const { sqlite, handle } = seededDb();
    sqlite.exec(
      `INSERT INTO projects (id, name, path, default_branch, created_at, updated_at)
       VALUES ('p2', 'web', '/tmp/p2', 'main', 0, 0)`,
    );
    const repo = new ConnectorRepo(handle);
    const created = repo.create({
      type: "sentry",
      projectId: "p2",
      name: "s",
      config: CONFIG,
    });

    repo.setRunResult(created.id, {
      nextRunAt: 123,
      attempts: 2,
      lastError: "AUTH_FAILED",
      lastWarning: null,
      lastSyncedAt: 456,
    });

    expect(repo.get(created.id)).toMatchObject({
      nextRunAt: 123,
      attempts: 2,
      lastError: "AUTH_FAILED",
      lastSyncedAt: 456,
    });
  });
});
