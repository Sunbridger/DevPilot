import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { captureWorktreeTree, collectPatch } from "../src/index.ts";

function git(cwd: string, args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "color.ui=false", "-c", "core.quotepath=false", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}

function makeRepo(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "devpilot-")), "repo");
  mkdirSync(join(dir, "src"), { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "test@devpilot.local"]);
  git(dir, ["config", "user.name", "DevPilot Test"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(dir, ".gitignore"), "coverage/\n");
  writeFileSync(join(dir, "src/a.txt"), "v1\n");
  git(dir, ["add", "-A"]);
  git(dir, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"]);
  return dir;
}

describe("baseline capture", () => {
  it("leaves the real index untouched", async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, "notes.txt"), "baseline\n");
    const before = git(repo, ["status", "--porcelain"]);

    const tree = await captureWorktreeTree(repo);

    expect(git(repo, ["status", "--porcelain"])).toBe(before);
    expect(git(repo, ["diff", "--cached"])).toBe("");
    expect(tree).toMatch(/^[0-9a-f]{40}$/);
  });

  it("keeps baseline artifacts out of the agent patch", async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, "notes.txt"), "baseline\n");
    mkdirSync(join(repo, "coverage"), { recursive: true });
    writeFileSync(join(repo, "coverage/out.txt"), "artifact\n");
    const tree = await captureWorktreeTree(repo);

    writeFileSync(join(repo, "src/a.txt"), "v2\n");
    writeFileSync(join(repo, "src/b.txt"), "new\n");
    const { patch } = await collectPatch(repo, tree);

    expect(patch).toContain("b/src/b.txt");
    expect(patch).toContain("+v2");
    expect(patch).not.toContain("notes.txt");
    expect(patch).not.toContain("coverage/out.txt");
    expect(git(repo, ["diff", "--cached"])).toBe("");
  });
});
