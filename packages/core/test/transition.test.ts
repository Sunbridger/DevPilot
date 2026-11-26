import { describe, it, expect } from "vitest";
import { isTerminal, transition } from "../src/index.ts";

describe("task status machine", () => {
  it("allows QUEUED -> PREPARING", () => {
    expect(transition("QUEUED", "PREPARING").ok).toBe(true);
  });

  it("rejects PREPARING -> COMPLETED", () => {
    expect(transition("PREPARING", "COMPLETED")).toEqual({
      ok: false,
      reason: "ILLEGAL_TRANSITION",
    });
  });

  it("treats COMPLETED/FAILED/CANCELLED as terminal", () => {
    for (const s of ["COMPLETED", "FAILED", "CANCELLED"] as const) {
      expect(isTerminal(s)).toBe(true);
      expect(transition(s, "QUEUED")).toEqual({
        ok: false,
        reason: "TERMINAL",
      });
    }
  });

  it("supports plan rejection back to PLANNING", () => {
    expect(transition("PLAN_REVIEW", "PLANNING").ok).toBe(true);
  });

  it("supports verification retry back to EXECUTING", () => {
    expect(transition("VERIFYING", "EXECUTING").ok).toBe(true);
  });
});
