import { describe, expect, it } from "vitest";
import { projectPatch } from "./issue-project.ts";

describe("projectPatch", () => {
  it("omits projectId when the binding did not change", () => {
    expect(projectPatch("p1", "p1")).toEqual({});
    expect(projectPatch(null, "")).toEqual({});
    expect(projectPatch(undefined, "")).toEqual({});
  });

  it("sends the new binding when it changed", () => {
    expect(projectPatch("p1", "p2")).toEqual({ projectId: "p2" });
    expect(projectPatch(null, "p2")).toEqual({ projectId: "p2" });
    expect(projectPatch("p1", "")).toEqual({ projectId: null });
  });
});
