import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../lib/types.ts";
import { fixActivity } from "./fix-activity.ts";

function event(id: number, kind: string, payload: unknown): TaskEvent {
  return {
    id,
    taskId: "t1",
    ts: id,
    kind,
    level: "info",
    payload: JSON.stringify(payload),
  };
}

describe("fixActivity", () => {
  it("returns an empty activity without tool calls", () => {
    expect(fixActivity([])).toEqual({ tool: null, target: null, files: 0 });
  });

  it("reports the latest tool and counts edited files", () => {
    const events = [
      event(1, "tool_use", { name: "Edit", input: { file_path: "a.ts" } }),
      event(2, "tool_use", { name: "Edit", input: { file_path: "a.ts" } }),
      event(3, "tool_use", { name: "Write", input: { file_path: "b.ts" } }),
      event(4, "tool_use", { name: "Bash", input: { command: "npm test" } }),
    ];
    expect(fixActivity(events)).toEqual({
      tool: "Bash",
      target: "npm test",
      files: 2,
    });
  });
});
