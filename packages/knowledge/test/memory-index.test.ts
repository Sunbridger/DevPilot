import { describe, it, expect } from "vitest";
import { buildMemoryIndex } from "../src/memory-index.ts";
import type { MemoryIndexEntry } from "../src/memory-index.ts";

function entry(
  id: string,
  kind: "topic" | "postmortem",
  overrides: Partial<MemoryIndexEntry> = {},
): MemoryIndexEntry {
  return {
    id,
    kind,
    fileName: kind === "topic" ? `topics/${id}.md` : `postmortems/${id}.md`,
    title: `标题${id}`,
    summary: `摘要${id}`,
    tags: ["src/auth.ts"],
    pinned: false,
    ...overrides,
  };
}

describe("memory index", () => {
  it("puts topics first and respects the entry caps", () => {
    const entries = [
      ...Array.from({ length: 12 }, (_, i) => entry(`t${i}`, "topic")),
      ...Array.from({ length: 30 }, (_, i) => entry(`p${i}`, "postmortem")),
    ];
    const md = buildMemoryIndex(entries);

    expect(md.indexOf("topics/t0.md")).toBeLessThan(
      md.indexOf("postmortems/p0.md"),
    );
    expect(md.match(/topics\//g)?.length).toBe(10);
    expect(md.match(/postmortems\//g)?.length).toBe(20);
    expect(md.length).toBeLessThanOrEqual(2800);
  });

  it("trims long fields and keeps the generated header", () => {
    const md = buildMemoryIndex([
      {
        ...entry("t1", "topic"),
        title: "标".repeat(100),
        summary: "摘".repeat(400),
        tags: Array.from({ length: 5 }, (_, i) => `src/very/long/${i}.ts`),
      },
    ]);

    expect(md.startsWith("# 项目记忆")).toBe(true);
    expect(md).not.toContain("标".repeat(100));
    expect(md).toContain("…");
    expect(md.match(/src\/very\/long/g)?.length).toBe(3);
  });
});
