import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { createMemoryProjection } from "../src/memory-files.ts";

const topic = {
  id: "topic_1",
  kind: "topic" as const,
  title: "登录态",
  summary: "并发刷新",
  tags: ["src/auth.ts"],
  contentMd: "# 登录态",
  pinned: false,
};
const postmortem = {
  id: "pm_1",
  kind: "postmortem" as const,
  title: "登录 401",
  summary: "刷新未加锁",
  tags: ["src/auth.ts"],
  contentMd: "# 登录 401",
  pinned: false,
};

describe("memory projection", () => {
  it("writes MEMORY.md plus topic and postmortem files", async () => {
    const root = mkdtempSync(join(tmpdir(), "pm-mem-"));
    const projection = createMemoryProjection({
      root,
      listMemory: async () => [topic, postmortem],
    });
    const result = await projection.materialize("p1");
    const dir = join(root, "p1");

    expect(result?.dir).toBe(dir);
    expect(result?.entries.map((entry) => entry.fileName)).toEqual([
      "topics/topic_1.md",
      "postmortems/pm_1.md",
    ]);
    expect(result?.indexText).toContain("topics/topic_1.md");
    expect(readFileSync(join(dir, "MEMORY.md"), "utf8")).toBe(
      result?.indexText,
    );
    expect(readFileSync(join(dir, "topics/topic_1.md"), "utf8")).toBe(
      "# 登录态",
    );
    expect(readdirSync(join(dir, "postmortems"))).toEqual(["pm_1.md"]);
  });

  it("removes stale files and clears the project on an empty set", async () => {
    const root = mkdtempSync(join(tmpdir(), "pm-mem-"));
    const dir = join(root, "p1");
    let docs = [topic];
    const projection = createMemoryProjection({
      root,
      listMemory: async () => docs,
    });
    await projection.materialize("p1");
    writeFileSync(join(dir, "topics", "stale.md"), "old");

    docs = [];
    expect(await projection.materialize("p1")).toBeNull();
    expect(existsSync(dir)).toBe(false);

    docs = [topic];
    await projection.materialize("p1");
    expect(readdirSync(join(dir, "topics"))).toEqual(["topic_1.md"]);
  });

  it("returns null and creates nothing when there is no memory", async () => {
    const root = mkdtempSync(join(tmpdir(), "pm-mem-"));
    const projection = createMemoryProjection({
      root,
      listMemory: async () => [],
    });
    expect(await projection.materialize("p2")).toBeNull();
    expect(existsSync(join(root, "p2"))).toBe(false);
  });
});
