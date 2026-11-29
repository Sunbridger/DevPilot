import { describe, it, expect } from "vitest";
import { IpcRequestSchema, parseRpcLine, encodeRpc } from "../src/index.ts";

describe("ipc contract", () => {
  it("rejects an unknown channel", () => {
    expect(IpcRequestSchema.safeParse({ ch: "nope" }).success).toBe(false);
  });

  it("applies the default list limit", () => {
    const parsed = IpcRequestSchema.parse({ ch: "issues.list", args: {} });
    expect(parsed).toMatchObject({ ch: "issues.list", args: { limit: 200 } });
  });

  it("rejects a limit above the UI cap", () => {
    expect(
      IpcRequestSchema.safeParse({ ch: "issues.list", args: { limit: 5000 } })
        .success,
    ).toBe(false);
  });

  it("accepts an enqueue that resolves the project from the binding", () => {
    expect(
      IpcRequestSchema.safeParse({ ch: "tasks.enqueue", args: { issueId: "i1" } })
        .success,
    ).toBe(true);
  });

  it("rejects a malformed enqueue", () => {
    expect(
      IpcRequestSchema.safeParse({ ch: "tasks.enqueue", args: { projectId: "p1" } })
        .success,
    ).toBe(false);
  });

  it("accepts autofix project settings", () => {
    const parsed = IpcRequestSchema.safeParse({
      ch: "projects.update",
      args: {
        id: "p1",
        autoFix: true,
        autoFixRequireApproval: false,
        autoFixMinConfidence: "high",
        autoFixDailyBudgetCny: 50,
        autoFixMaxQueued: 1,
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects an empty autofix queue", () => {
    expect(
      IpcRequestSchema.safeParse({
        ch: "projects.update",
        args: { id: "p1", autoFixMaxQueued: 0 },
      }).success,
    ).toBe(false);
  });

  it("parses knowledge channels and rejects unknown status", () => {
    expect(
      IpcRequestSchema.safeParse({ ch: "knowledge.list", args: {} }).success,
    ).toBe(true);
    expect(
      IpcRequestSchema.safeParse({
        ch: "knowledge.consolidate",
        args: { projectId: "p1" },
      }).success,
    ).toBe(true);
    expect(
      IpcRequestSchema.safeParse({
        ch: "knowledge.generate",
        args: { taskId: "t1" },
      }).success,
    ).toBe(true);
    expect(
      IpcRequestSchema.safeParse({
        ch: "knowledge.setStatus",
        args: { id: "k1", status: "nope" },
      }).success,
    ).toBe(false);
    expect(
      IpcRequestSchema.safeParse({
        ch: "projects.update",
        args: { id: "p1", autoSummary: true },
      }).success,
    ).toBe(true);
  });
});

describe("rpc framing", () => {
  it("round-trips one message per line", () => {
    const line = encodeRpc({ kind: "call", id: 7, ch: "ping", args: {} });
    expect(line.endsWith("\n")).toBe(true);
    expect(parseRpcLine(line)).toEqual({
      kind: "call",
      id: 7,
      ch: "ping",
      args: {},
    });
  });

  it("returns null for junk instead of throwing", () => {
    expect(parseRpcLine("not json")).toBeNull();
    expect(parseRpcLine('{"kind":"nope"}')).toBeNull();
  });

  it("accepts merge requests and defaults removeWorktree", () => {
    expect(
      IpcRequestSchema.safeParse({ ch: "tasks.mergeTargets", args: { taskId: "t1" } })
        .success,
    ).toBe(true);
    const parsed = IpcRequestSchema.parse({
      ch: "tasks.merge",
      args: { taskId: "t1", targetBranch: "main" },
    });
    expect(parsed).toMatchObject({ args: { removeWorktree: true } });
  });

  it("rejects an empty merge target", () => {
    expect(
      IpcRequestSchema.safeParse({
        ch: "tasks.merge",
        args: { taskId: "t1", targetBranch: "" },
      }).success,
    ).toBe(false);
  });
});
