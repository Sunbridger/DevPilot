import { describe, it, expect } from "vitest";
import { normalizeSentryIssue, releaseFromEvent } from "../src/sentry.ts";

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

  it("carries the last release version when the list payload has one", () => {
    const issue = normalizeSentryIssue({
      id: "1",
      lastRelease: { version: "shop@abc1234" },
    });
    expect(issue.releaseVersion).toBe("shop@abc1234");
  });

  it("reads the release from a latest event", () => {
    expect(releaseFromEvent({ release: "shop@abc1234" })).toBe("shop@abc1234");
    expect(releaseFromEvent({ release: null })).toBeNull();
    expect(releaseFromEvent(null)).toBeNull();
  });

  it("reads the release object Sentry returns for events", () => {
    expect(
      releaseFromEvent({
        release: { version: "0b809aeb6500c9c1d20fc15b2e63ab7fbae7cbb2" },
      }),
    ).toBe("0b809aeb6500c9c1d20fc15b2e63ab7fbae7cbb2");
  });

  it("falls back to the release tag when there is no top-level release", () => {
    expect(
      releaseFromEvent({
        tags: [{ key: "release", value: "0b809aeb6500" }],
      }),
    ).toBe("0b809aeb6500");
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
});
