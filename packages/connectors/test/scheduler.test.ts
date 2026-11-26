import { describe, it, expect } from "vitest";
import { nextDelay, runTick } from "../src/scheduler.ts";
import type { BaseConnector } from "../src/base.ts";

const NOW = 1_760_000_000_000;

const normalizer = (raw: unknown) => ({
  externalId: String((raw as { id: string }).id),
  title: "t",
  descriptionMd: "d",
  severity: "high" as const,
  sourceStatus: "open" as const,
  stackTrace: [],
  occurrenceCount: 1,
  occurredAt: 0,
  raw,
});

function connector(overrides: Partial<BaseConnector> = {}): BaseConnector {
  return {
    type: "sentry",
    fetchEvents: async () => ({
      events: [{ externalId: "1", kind: "issue.created", occurredAt: 0, raw: { id: "1" } }],
      nextCursor: "c2",
    }),
    normalize: normalizer,
    ...overrides,
  };
}

describe("polling scheduler", () => {
  it("advances the cursor only after a successful ingest", async () => {
    const saved: Array<string | undefined> = [];
    const store = {
      ingest: async (input: { nextCursor?: string }) => {
        saved.push(input.nextCursor);
      },
    };

    const report = await runTick({
      connectors: [{ id: "c1", connector: connector(), pollMs: 60_000 }],
      store,
      now: () => NOW,
    });

    expect(report.ok).toHaveLength(1);
    expect(saved).toEqual(["c2"]);
  });

  it("does not advance the cursor when ingest fails", async () => {
    const store = {
      ingest: async () => {
        throw new Error("DB_DOWN");
      },
    };

    const report = await runTick({
      connectors: [{ id: "c1", connector: connector(), pollMs: 60_000 }],
      store,
      now: () => NOW,
    });

    expect(report.failed).toHaveLength(1);
    expect(report.failed[0]).toMatchObject({ id: "c1", error: "Error: DB_DOWN" });
  });

  it("backs off exponentially and caps at one hour", () => {
    expect(nextDelay(0)).toBe(30_000);
    expect(nextDelay(1)).toBe(120_000);
    expect(nextDelay(2)).toBe(600_000);
    expect(nextDelay(3)).toBe(3_600_000);
    expect(nextDelay(99)).toBe(3_600_000);
  });
});
