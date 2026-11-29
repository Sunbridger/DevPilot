import { describe, expect, it } from "vitest";
import type { FixPlan } from "./types.ts";
import { planGate } from "./plan-gate.ts";

const base: FixPlan = {
  summary: "s",
  rootCause: {
    statement: "r",
    evidence: [{ file: "a.ts", line: 1, why: "w" }],
    confidence: "high",
  },
  files: [{ path: "a.ts", reason: "r" }],
  steps: [{ order: 1, description: "d" }],
  testPlan: [],
  risks: [],
};

describe("plan approval gate", () => {
  it("allows a confident plan without assumptions", () => {
    expect(planGate(base)).toMatchObject({ disabled: false });
  });

  it("blocks low confidence and points to the discussion", () => {
    const gate = planGate({ ...base, rootCause: { ...base.rootCause, confidence: "low" } });
    expect(gate.disabled).toBe(false);
    expect(gate.advisory).toBe(true);
    expect(gate.guidance).toContain("方案讨论");
  });

  it("blocks high-impact assumptions", () => {
    const gate = planGate({
      ...base,
      assumptions: [
        { statement: "only web", ifWrong: "mobile breaks", impact: "high" },
      ],
    });
    expect(gate.disabled).toBe(false);
    expect(gate.advisory).toBe(true);
    expect(gate.reason).toContain("only web");
  });

  it("blocks a plan marked blocked and tells the user to re-enqueue", () => {
    const gate = planGate({
      ...base,
      blocked: { reason: "missing behavior", needed: ["product"] },
    });
    expect(gate.disabled).toBe(true);
    expect(gate.guidance).toContain("重新修复");
  });
});
