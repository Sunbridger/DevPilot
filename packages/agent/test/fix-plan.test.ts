import Ajv from "ajv";
import { describe, it, expect } from "vitest";
import { FixPlanSchema } from "../src/schemas/fix-plan.ts";

const validate = new Ajv({ strict: false }).compile(FixPlanSchema as object);

const validPlan = {
  summary: "fix null deref",
  rootCause: {
    statement: "user may be null",
    evidence: [{ file: "src/a.ts", line: 12, why: "no guard" }],
    confidence: "high",
  },
  files: [{ path: "src/a.ts", reason: "add guard" }],
  steps: [{ order: 1, description: "add null check" }],
  testPlan: ["pnpm test a"],
  risks: ["none"],
};

describe("FixPlan schema", () => {
  it("accepts a well-formed plan", () => {
    expect(validate(validPlan)).toBe(true);
  });

  it("rejects unknown top-level fields", () => {
    expect(validate({ ...validPlan, surprise: true })).toBe(false);
  });

  it("tolerates confidence at the top level and missing rootCause.confidence", () => {
    const { confidence: _confidence, ...rootCause } = validPlan.rootCause;
    expect(
      validate({
        ...validPlan,
        confidence: "high",
        rootCause,
      }),
    ).toBe(true);
  });

  it("rejects a plan without evidence", () => {
    expect(
      validate({
        ...validPlan,
        rootCause: { ...validPlan.rootCause, evidence: [] },
      }),
    ).toBe(false);
  });

  it("accepts assumptions, alternatives and a blocked reason", () => {
    expect(
      validate({
        ...validPlan,
        assumptions: [
          { statement: "only web calls it", ifWrong: "mobile breaks", impact: "high" },
        ],
        alternatives: [{ approach: "change caller", whyNot: "wider blast radius" }],
        blocked: { reason: "missing expected behavior", needed: ["product decision"] },
      }),
    ).toBe(true);
    expect(
      validate({ ...validPlan, assumptions: [{ statement: "x" }] }),
    ).toBe(false);
  });

  it("has no required key missing from properties", () => {
    const props = Object.keys((FixPlanSchema as any).properties);
    for (const key of (FixPlanSchema as any).required) {
      expect(props).toContain(key);
    }
  });
});
