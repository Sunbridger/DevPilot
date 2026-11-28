import { describe, it, expect } from "vitest";
import {
  mergeBlockedReason,
  mergeDefaults,
  selectableBranches,
} from "./merge-model.ts";
import type { MergeTargets } from "../../lib/types.ts";

function targets(overrides: Partial<MergeTargets> = {}): MergeTargets {
  return {
    taskBranch: "devpilot/abcdef12",
    defaultBranch: "main",
    currentBranch: "main",
    dirty: false,
    branches: ["main", "release", "devpilot/abcdef12", "devpilot/99999999"],
    merged: null,
    ...overrides,
  };
}

describe("mergeDefaults", () => {
  it("defaults to the project default branch and deletes the worktree", () => {
    expect(mergeDefaults(targets())).toEqual({
      targetBranch: "main",
      removeWorktree: true,
    });
  });
});

describe("mergeBlockedReason", () => {
  it("blocks a dirty checked-out target", () => {
    expect(mergeBlockedReason(targets({ dirty: true }), "main")).toContain(
      "未提交改动",
    );
  });

  it("allows a dirty tree when the target is not checked out", () => {
    expect(
      mergeBlockedReason(targets({ dirty: true, currentBranch: "other" }), "main"),
    ).toBeNull();
  });

  it("blocks merging into the task branch", () => {
    expect(
      mergeBlockedReason(targets(), "devpilot/abcdef12"),
    ).toContain("任务自己的分支");
  });

  it("blocks an already merged task", () => {
    expect(
      mergeBlockedReason(
        targets({ merged: { commit: "abc", branch: "main", at: 1 } }),
        "main",
      ),
    ).toContain("已经合并过");
  });

  it("lists only real branches, never task branches", () => {
    expect(selectableBranches(targets())).toEqual(["main", "release"]);
  });
});
