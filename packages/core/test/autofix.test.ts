import { describe, it, expect } from "vitest";
import {
  autofixDecision,
  blockExpired,
  meetsConfidence,
  severityMeets,
} from "../src/autofix.ts";
import type { AutofixIssueRow, AutofixProjectRow } from "../src/autofix.ts";

const project: AutofixProjectRow = {
  id: "p1",
  enabled: true,
  autoFix: true,
  enabledAt: 100,
  minSeverity: "high",
  maxQueued: 1,
  dailyBudgetCny: 20,
};

const issue: AutofixIssueRow = {
  id: "i1",
  projectId: "p1",
  severity: "critical",
  sourceStatus: "open",
  releaseVersion: "v1",
  releaseCommit: null,
  lastSeenAt: 200,
  hasAnyTask: false,
  blocked: null,
};

const ctx = { queued: 0, spentTodayCny: 0 };

describe("severityMeets", () => {
  it("compares by rank, not enum order", () => {
    expect(severityMeets("critical", "high")).toBe(true);
    expect(severityMeets("medium", "high")).toBe(false);
    expect(severityMeets("info", "info")).toBe(true);
  });
});

describe("meetsConfidence", () => {
  it("treats a missing confidence as low", () => {
    expect(meetsConfidence(undefined, "low")).toBe(true);
    expect(meetsConfidence(undefined, "medium")).toBe(false);
    expect(meetsConfidence("high", "medium")).toBe(true);
    expect(meetsConfidence("low", "medium")).toBe(false);
  });
});

describe("blockExpired", () => {
  it("retries release_forbidden after 30 minutes", () => {
    const now = 100 * 60_000;
    expect(blockExpired("release_forbidden", now - 31 * 60_000, now)).toBe(true);
    expect(blockExpired("release_forbidden", now - 10 * 60_000, now)).toBe(false);
  });

  it("retries release_missing after 30 minutes too", () => {
    const now = 100 * 60_000;
    expect(blockExpired("release_missing", now - 31 * 60_000, now)).toBe(true);
    expect(blockExpired("release_missing", now - 5 * 60_000, now)).toBe(false);
  });

  it("never expires commit_missing", () => {
    expect(blockExpired("commit_missing", 0, 10 ** 12)).toBe(false);
    expect(blockExpired(null, 0, 10 ** 12)).toBe(false);
  });
});

describe("autofixDecision", () => {
  it("enqueues an eligible issue", () => {
    expect(autofixDecision(issue, project, ctx)).toEqual({ enqueue: true });
  });

  it("skips a disabled project or disabled autofix", () => {
    expect(autofixDecision(issue, { ...project, enabled: false }, ctx)).toEqual({
      enqueue: false,
      reason: "disabled",
    });
    expect(autofixDecision(issue, { ...project, autoFix: false }, ctx)).toEqual({
      enqueue: false,
      reason: "disabled",
    });
  });

  it("skips issues that are not open", () => {
    expect(
      autofixDecision({ ...issue, sourceStatus: "resolved" }, project, ctx),
    ).toEqual({ enqueue: false, reason: "not_open" });
  });

  it("skips issues that already had a task", () => {
    expect(autofixDecision({ ...issue, hasAnyTask: true }, project, ctx)).toEqual({
      enqueue: false,
      reason: "has_task",
    });
  });

  it("skips blocked issues", () => {
    expect(
      autofixDecision({ ...issue, blocked: "release_missing" }, project, ctx),
    ).toEqual({ enqueue: false, reason: "blocked" });
  });

  it("skips issues last seen before autofix was enabled", () => {
    expect(autofixDecision({ ...issue, lastSeenAt: 99 }, project, ctx)).toEqual({
      enqueue: false,
      reason: "before_enabled",
    });
  });

  it("skips below the severity threshold", () => {
    expect(autofixDecision({ ...issue, severity: "medium" }, project, ctx)).toEqual({
      enqueue: false,
      reason: "severity",
    });
  });

  it("skips when the queue is full", () => {
    expect(autofixDecision(issue, project, { ...ctx, queued: 1 })).toEqual({
      enqueue: false,
      reason: "queue_full",
    });
  });

  it("treats a zero budget as unlimited", () => {
    expect(
      autofixDecision(issue, { ...project, dailyBudgetCny: 0 }, {
        ...ctx,
        spentTodayCny: 999,
      }),
    ).toEqual({ enqueue: true });
  });

  it("skips when the daily budget is exhausted", () => {
    expect(autofixDecision(issue, project, { ...ctx, spentTodayCny: 20 })).toEqual({
      enqueue: false,
      reason: "budget",
    });
  });
});
