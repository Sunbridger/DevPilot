import { describe, it, expect } from "vitest";
import { normalizeSentryIssue } from "../src/sentry.ts";

function hugeStack(count: number) {
  return {
    id: "1",
    title: "boom",
    entries: [
      {
        type: "exception",
        data: {
          values: [
            {
              stacktrace: {
                frames: Array.from({ length: count }, (_, i) => ({
                  filename: `src/f${i}.ts`,
                  function: "fn",
                  lineNo: i + 1,
                })),
              },
            },
          ],
        },
      },
    ],
  };
}

describe("sentry normalization", () => {
  it("truncates a huge stack trace and description", () => {
    const issue = normalizeSentryIssue(hugeStack(200));
    expect(issue.stackTrace).toHaveLength(50);
    expect(issue.descriptionMd.length).toBeLessThanOrEqual(20_001);
  });

  it("does not throw on a nearly empty payload", () => {
    const issue = normalizeSentryIssue({ id: "x" });
    expect(issue.externalId).toBe("x");
    expect(issue.title.length).toBeGreaterThan(0);
    expect(issue.severity).toBe("medium");
  });

  it("maps Sentry levels to severities", () => {
    expect(normalizeSentryIssue({ id: "1", level: "fatal" }).severity).toBe("critical");
    expect(normalizeSentryIssue({ id: "2", level: "error" }).severity).toBe("high");
    expect(normalizeSentryIssue({ id: "3", level: "warning" }).severity).toBe("medium");
    expect(normalizeSentryIssue({ id: "4", level: "debug" }).severity).toBe("info");
  });

  it("keeps upstream status separate from local status", () => {
    expect(normalizeSentryIssue({ id: "1", status: "resolved" }).sourceStatus).toBe("resolved");
    expect(normalizeSentryIssue({ id: "2", status: "ignored" }).sourceStatus).toBe("ignored_upstream");
    expect(normalizeSentryIssue({ id: "3" }).sourceStatus).toBe("open");
  });

  it("uses the upstream count instead of inventing one", () => {
    expect(normalizeSentryIssue({ id: "1", count: 42 }).occurrenceCount).toBe(42);
    expect(normalizeSentryIssue({ id: "2" }).occurrenceCount).toBe(0);
  });
});
