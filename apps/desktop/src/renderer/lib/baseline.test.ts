import { describe, it, expect } from "vitest";
import { baselineLabel } from "./baseline.ts";

const base = {
  useWorktree: true,
  releaseVersion: null,
  baseCommit: "0b809aeb6500c9c1",
  defaultBranch: "main",
  currentBranch: "main",
  headCommit: "abcdef1234567890",
};

describe("baselineLabel", () => {
  it("shows the default branch and short commit for a manual worktree task", () => {
    expect(baselineLabel(base)).toBe("main @0b809aeb");
  });

  it("shows the release for an autofix baseline", () => {
    expect(baselineLabel({ ...base, releaseVersion: "0b809aeb6500" })).toBe(
      "release @0b809aeb",
    );
  });

  it("falls back to the branch when the base commit was not recorded", () => {
    expect(baselineLabel({ ...base, baseCommit: null })).toBe("main");
  });

  it("uses the current branch and HEAD in direct mode", () => {
    expect(baselineLabel({ ...base, useWorktree: false })).toBe(
      "main @abcdef12",
    );
  });

  it("labels a detached HEAD in direct mode", () => {
    expect(
      baselineLabel({ ...base, useWorktree: false, currentBranch: null }),
    ).toBe("detached HEAD @abcdef12");
  });
});
