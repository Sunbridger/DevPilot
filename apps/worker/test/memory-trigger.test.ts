import { describe, it, expect } from "vitest";
import { shouldConsolidate } from "../src/memory-trigger.ts";

describe("memory consolidation trigger", () => {
  it("runs at 20 unmerged docs before the first consolidation", () => {
    expect(shouldConsolidate({ count: 20, fresh: 0, lastState: null })).toBe(
      true,
    );
    expect(shouldConsolidate({ count: 19, fresh: 0, lastState: null })).toBe(
      false,
    );
  });

  it("uses new docs after a completed run to avoid repeat drafts", () => {
    expect(
      shouldConsolidate({ count: 25, fresh: 7, lastState: "done" }),
    ).toBe(false);
    expect(
      shouldConsolidate({ count: 25, fresh: 8, lastState: "done" }),
    ).toBe(true);
  });

  it("never queues while pending or running", () => {
    for (const state of ["pending", "running"] as const) {
      expect(shouldConsolidate({ count: 100, fresh: 100, lastState: state })).toBe(
        false,
      );
    }
  });
});
