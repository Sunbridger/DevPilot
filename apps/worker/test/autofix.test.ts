import { describe, it, expect, vi } from "vitest";
import { openDb, IssueRepo, TaskRepo, LogRepo } from "@devpilot/db";
import { runAutofixSweep } from "../src/autofix.ts";
import type { LatestReleaseResult } from "../src/autofix.ts";

const NOW = 1_760_000_000_000;

function seeded(options: {
  minSeverity?: string;
  maxQueued?: number;
  budget?: number;
  enabledAt?: number | null;
} = {}) {
  const db = openDb(":memory:");
  db.sqlite.exec(`
    INSERT INTO connectors (id, type, name, config_enc, enabled, created_at)
      VALUES ('c1', 'sentry', 'sentry', x'00', 1, 0);
    INSERT INTO projects
      (id, name, path, default_branch, enabled, use_worktree, auto_fix, auto_fix_enabled_at,
       auto_fix_min_severity, auto_fix_max_queued, auto_fix_daily_budget_cny,
       created_at, updated_at)
      VALUES ('p1', 'proj', '/tmp/repo-p1', 'main', 1, 1, 1, ${options.enabledAt === null ? 0 : (options.enabledAt ?? 100)},
       '${options.minSeverity ?? "high"}', ${options.maxQueued ?? 2}, ${options.budget ?? 20}, 0, 0);
    INSERT INTO issues
      (id, connector_id, external_id, title, description_md, severity, source_status,
       content_hash, first_seen_at, last_seen_at, release_version, created_at, updated_at)
      VALUES
      ('i1', 'c1', 'e1', 'boom', 'desc', 'high', 'open', 'h1', 0, 200, 'v1', 0, 0),
      ('i2', 'c1', 'e2', 'bang', 'desc', 'medium', 'open', 'h2', 0, 200, 'v1', 0, 0);
    INSERT INTO issue_project_bindings (issue_id, project_id, source, created_at)
      VALUES ('i1', 'p1', 'auto', 0), ('i2', 'p1', 'auto', 0);
  `);
  const issues = new IssueRepo(db);
  const tasks = new TaskRepo(db);
  const logs = new LogRepo(db);
  const enqueued: Array<{ issueId: string; baseCommit: string }> = [];
  const notified: Array<{ projectId: string; count: number }> = [];
  let n = 0;

  const deps = {
    db,
    issues,
    tasks,
    logs,
    resolver: {
      resolve: async () => ({ ok: true as const, commit: "abc1234" }),
    },
    model: () => null as string | null,
    latestRelease: (async (_issueId: string) => ({
      ok: false,
      reason: "release_missing",
    })) as (issueId: string) => Promise<LatestReleaseResult>,
    enqueue: async (input: { issueId: string; projectId: string; baseCommit: string }) => {
      enqueued.push(input);
      const id = `t${++n}`;
      await tasks.create({
        id,
        issueId: input.issueId,
        projectId: input.projectId,
        origin: "auto",
        baseCommit: input.baseCommit,
      });
      return id;
    },
    notifyBlocked: (projectId: string, count: number) => {
      notified.push({ projectId, count });
    },
    now: () => NOW,
  };
  return { db, issues, tasks, logs, deps, enqueued, notified };
}

describe("autofix sweep", () => {
  it("enqueues only issues meeting the severity threshold", async () => {
    const { deps, enqueued } = seeded();
    const report = await runAutofixSweep(deps);

    expect(report.enqueued).toBe(1);
    expect(enqueued.map((item) => item.issueId)).toEqual(["i1"]);
    expect(enqueued[0]?.baseCommit).toBe("abc1234");
  });

  it("stops at the per-project queue limit", async () => {
    const { deps, enqueued, tasks } = seeded({ maxQueued: 1 });
    await tasks.create({
      id: "existing",
      issueId: "i2",
      projectId: "p1",
      origin: "auto",
      status: "EXECUTING",
    });

    const report = await runAutofixSweep(deps);

    expect(report.enqueued).toBe(0);
    expect(enqueued).toHaveLength(0);
  });

  it("skips a project whose daily budget is exhausted", async () => {
    const { deps, db, enqueued } = seeded({ budget: 1 });
    db.sqlite.exec(`
      INSERT INTO agent_tasks (id, issue_id, project_id, status, origin, cost_usd, created_at, updated_at)
      VALUES ('old', 'i2', 'p1', 'COMPLETED', 'auto', 2, ${NOW}, ${NOW});
    `);

    const report = await runAutofixSweep(deps);

    expect(report.enqueued).toBe(0);
    expect(enqueued).toHaveLength(0);
  });

  it("treats a zero budget as unlimited", async () => {
    const { deps, db, enqueued } = seeded({ budget: 0 });
    db.sqlite.exec(`
      INSERT INTO agent_tasks (id, issue_id, project_id, status, origin, cost_usd, created_at, updated_at)
      VALUES ('old', 'i2', 'p1', 'COMPLETED', 'auto', 99, ${NOW}, ${NOW});
    `);

    expect((await runAutofixSweep(deps)).enqueued).toBe(1);
    expect(enqueued).toHaveLength(1);
  });

  it("ignores issues last seen before autofix was enabled", async () => {
    const { deps, db, enqueued } = seeded({ enabledAt: 300 });
    void db;

    expect((await runAutofixSweep(deps)).enqueued).toBe(0);
    expect(enqueued).toHaveLength(0);
  });

  it("blocks an issue once when no release can be found", async () => {
    const { deps, db, notified } = seeded();
    db.sqlite.exec("UPDATE issues SET release_version = NULL WHERE id = 'i1'");
    deps.latestRelease = vi.fn(async (issueId: string) =>
      issueId === "i1"
        ? ({ ok: false, reason: "release_missing" } as const)
        : ({ ok: true, version: "v1" } as const),
    );

    const first = await runAutofixSweep(deps);
    expect(first.blocked).toBe(1);
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ projectId: "p1", count: 1 });

    const second = await runAutofixSweep(deps);
    expect(second.blocked).toBe(0);
    expect(notified).toHaveLength(1);
  });

  it("captures the release from the latest event before resolving", async () => {
    const { deps, db, issues } = seeded();
    db.sqlite.exec("UPDATE issues SET release_version = NULL WHERE id = 'i1'");
    deps.latestRelease = async (issueId: string) =>
      issueId === "i1"
        ? { ok: true as const, version: "v9" }
        : { ok: true as const, version: "v1" };

    const report = await runAutofixSweep(deps);

    expect(report.enqueued).toBe(1);
    const row = db.sqlite
      .prepare("SELECT release_version FROM issues WHERE id = 'i1'")
      .get() as { release_version: string };
    expect(row.release_version).toBe("v9");
    expect(issues).toBeTruthy();
  });

  it("does not block on a transient latest-event failure", async () => {
    const { deps, db, enqueued, notified } = seeded();
    db.sqlite.exec("UPDATE issues SET release_version = NULL WHERE id = 'i1'");
    deps.latestRelease = async () => ({ ok: false, reason: "retry" });

    const report = await runAutofixSweep(deps);

    expect(report.enqueued).toBe(0);
    expect(report.blocked).toBe(0);
    expect(enqueued).toHaveLength(0);
    expect(notified).toHaveLength(0);
    const row = db.sqlite
      .prepare("SELECT autofix_blocked FROM issues WHERE id = 'i1'")
      .get() as { autofix_blocked: string | null };
    expect(row.autofix_blocked).toBeNull();
  });

  it("retries release_missing when the issue is seen again", async () => {
    const { deps, db } = seeded();
    db.sqlite
      .prepare(
        `UPDATE issues SET autofix_blocked = 'release_missing', autofix_blocked_at = ?,
                           last_seen_at = ?
          WHERE id = 'i1'`,
      )
      .run(NOW - 1000, NOW - 500);
    deps.latestRelease = async (issueId: string) =>
      issueId === "i1"
        ? { ok: true as const, version: "v2" }
        : { ok: false as const, reason: "release_missing" };

    const report = await runAutofixSweep(deps);

    expect(report.enqueued).toBe(1);
  });

  it("retries a release_forbidden issue after 30 minutes", async () => {
    const { deps, db } = seeded();
    db.sqlite
      .prepare(
        `UPDATE issues SET autofix_blocked = 'release_forbidden', autofix_blocked_at = ?
          WHERE id = 'i1'`,
      )
      .run(NOW - 31 * 60_000);

    const report = await runAutofixSweep(deps);

    expect(report.enqueued).toBe(1);
    const row = db.sqlite
      .prepare("SELECT autofix_blocked FROM issues WHERE id = 'i1'")
      .get() as { autofix_blocked: string | null };
    expect(row.autofix_blocked).toBeNull();
  });

  it("keeps a recent release_forbidden issue blocked", async () => {
    const { deps, db } = seeded();
    db.sqlite
      .prepare(
        `UPDATE issues SET autofix_blocked = 'release_forbidden', autofix_blocked_at = ?
          WHERE id = 'i1'`,
      )
      .run(NOW - 10 * 60_000);

    expect((await runAutofixSweep(deps)).enqueued).toBe(0);
  });

  it("estimates DeepSeek spend from result events when cost_usd is zero", async () => {
    const { deps, db, enqueued } = seeded({ budget: 1 });
    deps.model = () => "deepseek-flash";
    db.sqlite.exec(`
      INSERT INTO agent_tasks (id, issue_id, project_id, status, origin, cost_usd, created_at, updated_at)
      VALUES ('old', 'i2', 'p1', 'COMPLETED', 'auto', 0, ${NOW}, ${NOW});
      INSERT INTO task_logs (task_id, ts, kind, level, payload)
      VALUES ('old', ${NOW}, 'result', 'info',
        '{"usage":{"inputTokens":1000000,"outputTokens":0}}');
    `);

    expect((await runAutofixSweep(deps)).enqueued).toBe(0);
    expect(enqueued).toHaveLength(0);
  });
});
