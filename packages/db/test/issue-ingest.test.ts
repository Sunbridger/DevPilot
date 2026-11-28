import { describe, it, expect } from "vitest";
import { NOW, seededDb } from "./helpers.ts";
import { IssueRepo } from "../src/repositories/issues.ts";

function issue(overrides: Record<string, unknown> = {}) {
  return {
    externalId: "e1",
    title: "boom",
    descriptionMd: "desc",
    severity: "high" as const,
    sourceStatus: "open" as const,
    stackTrace: [],
    occurredAt: 1,
    raw: {},
    ...overrides,
  };
}

describe("issue ingest", () => {
  it("upserts by connector and external id, preserving local status", async () => {
    const { sqlite, handle } = seededDb();
    const repo = new IssueRepo(handle);

    await repo.ingest(
      { connectorId: "c1", issues: [issue()], nextCursor: "c2" },
      NOW,
    );
    sqlite
      .prepare("UPDATE issues SET local_status = 'fixed' WHERE external_id = 'e1'")
      .run();

    await repo.ingest(
      {
        connectorId: "c1",
        issues: [issue({ title: "boom2" })],
        nextCursor: "c3",
      },
      NOW + 1,
    );

    const rows = sqlite
      .prepare(
        "SELECT * FROM issues WHERE connector_id = 'c1' AND external_id = 'e1'",
      )
      .all() as Array<Record<string, unknown>>;

    expect(rows).toHaveLength(1);
    // 同步不覆盖用户可编辑字段；计数与本地状态照旧更新
    expect(rows[0].title).toBe("boom");
    expect(rows[0].local_status).toBe("fixed");
    expect(
      sqlite.prepare("SELECT cursor FROM connectors WHERE id = 'c1'").get(),
    ).toMatchObject({ cursor: "c3" });
  });

  it("assigns issue_number on insert and keeps the first stack trace", async () => {
    const { sqlite, handle } = seededDb();
    const repo = new IssueRepo(handle);

    const first = await repo.ingest(
      {
        connectorId: "c1",
        issues: [
          issue({
            externalId: "e3",
            stackTrace: [{ filename: "a.ts", function: "f", lineNo: 1 }],
            sourceProjectSlug: "proj-a",
          }),
        ],
      },
      NOW,
    );
    await repo.ingest(
      {
        connectorId: "c1",
        issues: [
          issue({
            externalId: "e3",
            stackTrace: [{ filename: "b.ts", function: "g", lineNo: 2 }],
            sourceProjectSlug: "proj-b",
          }),
        ],
      },
      NOW + 1,
    );

    expect(first.inserted).toEqual(["e3"]);
    const row = sqlite
      .prepare(
        "SELECT issue_number, stack_trace, source_project_slug FROM issues WHERE external_id = 'e3'",
      )
      .get() as {
      issue_number: number;
      stack_trace: string;
      source_project_slug: string;
    };
    expect(row.issue_number).toBe(1);
    expect(JSON.parse(row.stack_trace)[0].filename).toBe("a.ts");
    expect(row.source_project_slug).toBe("proj-a");
  });

  it("writes stack traces without touching counts or raw", async () => {
    const { sqlite, handle } = seededDb();
    const repo = new IssueRepo(handle);
    await repo.ingest(
      { connectorId: "c1", issues: [issue({ externalId: "e4" })] },
      NOW,
    );

    repo.updateStackTrace(
      "c1",
      "e4",
      {
        exceptions: [
          {
            type: "Error",
            value: "boom",
            mechanism: null,
            frames: [
              {
                filename: "src/App.tsx",
                function: "render",
                lineNo: 12,
                contextChecked: true,
              },
            ],
          },
        ],
        tags: {},
        breadcrumbs: [],
        request: null,
      },
      "fp-1",
      NOW + 5,
    );

    const row = sqlite
      .prepare(
        "SELECT stack_trace, fingerprint, raw FROM issues WHERE external_id = 'e4'",
      )
      .get() as {
      stack_trace: string;
      fingerprint: string;
      raw: string;
    };
    expect(JSON.parse(row.stack_trace).exceptions[0].frames[0].filename).toBe(
      "src/App.tsx",
    );
    expect(row.fingerprint).toBe("fp-1");
    expect(JSON.parse(row.raw)).toEqual({});
    expect(
      repo.missingStackTrace("c1", 10).map((row) => row.externalId),
    ).not.toContain("e4");
  });

  it("re-fetches legacy flat stacks once", async () => {
    const { handle } = seededDb();
    const repo = new IssueRepo(handle);
    await repo.ingest(
      {
        connectorId: "c1",
        issues: [
          issue({
            externalId: "e5",
            stackTrace: [{ filename: "a.ts", function: "f", lineNo: 1 }],
          }),
        ],
      },
      NOW,
    );

    expect(
      repo.missingStackTrace("c1", 10).map((row) => row.externalId),
    ).toContain("e5");

    repo.updateStackTrace("c1", "e5", {
      exceptions: [
        {
          type: "Error",
          value: "boom",
          mechanism: null,
          frames: [
            {
              filename: "a.ts",
              function: "f",
              lineNo: 1,
              contextChecked: true,
            },
          ],
        },
      ],
      tags: {},
      breadcrumbs: [],
      request: null,
    });
    expect(
      repo.missingStackTrace("c1", 10).map((row) => row.externalId),
    ).not.toContain("e5");
  });

  it("keeps the known release version when a later sync has none", async () => {
    const { sqlite, handle } = seededDb();
    const repo = new IssueRepo(handle);

    await repo.ingest(
      {
        connectorId: "c1",
        issues: [issue({ releaseVersion: "v1" }) as never],
      },
      NOW,
    );
    await repo.ingest(
      { connectorId: "c1", issues: [issue({ title: "boom2" })] },
      NOW + 1,
    );

    const row = sqlite
      .prepare(
        "SELECT release_version FROM issues WHERE connector_id = 'c1' AND external_id = 'e1'",
      )
      .get() as { release_version: string | null };
    expect(row.release_version).toBe("v1");
  });

  it("clears an autofix block when the release version changes", async () => {
    const { sqlite, handle } = seededDb();
    const repo = new IssueRepo(handle);

    await repo.ingest(
      { connectorId: "c1", issues: [issue({ releaseVersion: "v1" }) as never] },
      NOW,
    );
    sqlite
      .prepare(
        "UPDATE issues SET autofix_blocked = 'commit_missing', autofix_blocked_at = ? WHERE external_id = 'e1'",
      )
      .run(NOW);

    await repo.ingest(
      { connectorId: "c1", issues: [issue({ releaseVersion: "v2" }) as never] },
      NOW + 1,
    );

    const row = sqlite
      .prepare(
        "SELECT autofix_blocked FROM issues WHERE external_id = 'e1'",
      )
      .get() as { autofix_blocked: string | null };
    expect(row.autofix_blocked).toBeNull();
  });

  it("rolls back issues and cursor together when a row fails", async () => {
    const { sqlite, handle } = seededDb();
    const repo = new IssueRepo(handle);

    await expect(
      repo.ingest(
        {
          connectorId: "c1",
          issues: [
            issue({ externalId: "e8" }),
            issue({ externalId: "e9", title: null as never }),
          ],
          nextCursor: "c9",
        },
        NOW,
      ),
    ).rejects.toThrow();

    const count = sqlite
      .prepare("SELECT COUNT(*) AS n FROM issues WHERE external_id IN ('e8','e9')")
      .get() as { n: number };
    expect(count.n).toBe(0);
    expect(
      sqlite.prepare("SELECT cursor FROM connectors WHERE id = 'c1'").get(),
    ).toMatchObject({ cursor: null });
  });
});
