import { describe, expect, it } from "vitest";
import type { CommandResult } from "../../lib/types.ts";
import { verifyOutcome } from "./verify-card.tsx";

function result(exitCode: number): CommandResult {
  return { exitCode, durationMs: 1000, output: "" };
}

describe("verifyOutcome", () => {
  it("is not-run without a verify result", () => {
    expect(verifyOutcome(null, null)).toBe("not-run");
    expect(verifyOutcome(result(1), null)).toBe("not-run");
  });

  it("is verified when baseline failed and verify passed", () => {
    expect(verifyOutcome(result(1), result(0))).toBe("verified");
    expect(verifyOutcome(result(2), result(0))).toBe("verified");
  });

  it("is no-regression when both passed", () => {
    expect(verifyOutcome(result(0), result(0))).toBe("no-regression");
  });

  it("is regressed when verify still fails", () => {
    expect(verifyOutcome(result(1), result(1))).toBe("regressed");
    expect(verifyOutcome(null, result(1))).toBe("regressed");
  });
});
