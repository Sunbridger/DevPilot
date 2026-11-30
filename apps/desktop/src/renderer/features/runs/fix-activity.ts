import type { TaskEvent } from "../../lib/types.ts";

export interface FixActivity {
  tool: string | null;
  target: string | null;
  files: number;
}

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);

function payloadOf(event: TaskEvent): Record<string, unknown> {
  if (!event.payload) return {};
  try {
    const parsed = JSON.parse(event.payload) as unknown;
    return typeof parsed === "object" && parsed
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function fixActivity(events: TaskEvent[]): FixActivity {
  const files = new Set<string>();
  let tool: string | null = null;
  let target: string | null = null;

  for (const event of events) {
    if (event.kind !== "tool_use") continue;
    const payload = payloadOf(event);
    const name = typeof payload.name === "string" ? payload.name : "工具";
    const input =
      payload.input && typeof payload.input === "object"
        ? (payload.input as Record<string, unknown>)
        : {};
    tool = name;
    target = null;
    for (const key of ["file_path", "path", "command", "pattern", "query"]) {
      const value = input[key];
      if (typeof value === "string" && value.trim()) {
        target = value.trim();
        break;
      }
    }
    if (EDIT_TOOLS.has(name)) {
      const file = typeof input.file_path === "string" ? input.file_path : null;
      if (file) files.add(file);
    }
  }

  return { tool, target, files: files.size };
}
