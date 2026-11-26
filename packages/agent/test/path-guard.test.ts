import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { assertInsideWorktree } from "../src/guards/path.ts";

function setup() {
  const root = join(mkdtempSync(join(tmpdir(), "devpilot-guard-")), "wt");
  mkdirSync(join(root, "sub"), { recursive: true });
  writeFileSync(join(root, "sub/ok.txt"), "ok\n");
  return root;
}

describe("path guard", () => {
  it("accepts a file inside the worktree", async () => {
    const root = setup();
    await expect(
      assertInsideWorktree(root, join(root, "sub/ok.txt")),
    ).resolves.toBeUndefined();
  });

  it("rejects a sibling directory with the same prefix", async () => {
    const root = setup();
    const sibling = `${root}-evil`;
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, "x.txt"), "x\n");
    await expect(
      assertInsideWorktree(root, join(sibling, "x.txt")),
    ).rejects.toThrow(/escapes/);
  });

  it("rejects a symlink pointing outside", async () => {
    const root = setup();
    const link = join(root, "etc-link");
    symlinkSync("/etc", link, "dir");
    await expect(
      assertInsideWorktree(root, join(link, "passwd")),
    ).rejects.toThrow(/escapes/);
  });

  it("rejects dot-dot traversal", async () => {
    const root = setup();
    await expect(
      assertInsideWorktree(root, join(root, "..", "outside.txt")),
    ).rejects.toThrow(/escapes/);
  });

  it("allows creating a file in directories that do not exist yet", async () => {
    const root = setup();
    await expect(
      assertInsideWorktree(root, join(root, "new/deep/file.txt")),
    ).resolves.toBeUndefined();
  });

  it("rejects a dangling symlink that points outside", async () => {
    const root = setup();
    const link = join(root, "dangling");
    symlinkSync("/tmp/devpilot-does-not-exist.txt", link, "file");
    await expect(assertInsideWorktree(root, link)).rejects.toThrow(/escapes/);
  });
});
