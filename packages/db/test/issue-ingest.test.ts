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
    occurrenceCount: 5,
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
        issues: [issue({ title: "boom2", occurrenceCount: 9 })],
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
    expect(rows[0].title).toBe("boom2");
    expect(rows[0].occurrence_count).toBe(9);
    expect(rows[0].local_status).toBe("fixed");
    expect(
      sqlite.prepare("SELECT cursor FROM connectors WHERE id = 'c1'").get(),
    ).toMatchObject({ cursor: "c3" });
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
