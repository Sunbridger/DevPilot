import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { createMemoryProjection } from "../src/memory-files.ts";

describe("memory projection", () => {
  it("writes approved docs atomically and removes stale files", async () => {
    const root = mkdtempSync(join(tmpdir(), "pm-mem-"));
    const dir = join(root, "p1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "stale.md"), "old");

    const projection = createMemoryProjection({
      root,
      listApproved: async () => [
        {
          id: "k1",
          title: "登录 401",
          summary: "刷新未加锁",
          tags: ["src/auth.ts"],
          contentMd: "# 复盘",
        },
      ],
    });
    const result = await projection.materialize("p1");

    expect(result?.dir).toBe(dir);
    expect(result?.entries).toEqual([
      {
        fileName: "k1.md",
        title: "登录 401",
        summary: "刷新未加锁",
        tags: ["src/auth.ts"],
      },
    ]);
    expect(readFileSync(join(dir, "k1.md"), "utf8")).toBe("# 复盘");
    expect(readdirSync(dir)).toEqual(["k1.md"]);
  });

  it("returns null and creates nothing when there is no approved doc", async () => {
    const root = mkdtempSync(join(tmpdir(), "pm-mem-"));
    const projection = createMemoryProjection({
      root,
      listApproved: async () => [],
    });
    expect(await projection.materialize("p2")).toBeNull();
  });
});
