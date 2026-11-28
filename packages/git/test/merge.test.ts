import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  branchExists,
  commitAll,
  createWorktree,
  currentBranch,
  deleteBranch,
  isDirty,
  listBranches,
  mergeBranch,
} from "../src/index.ts";

function git(cwd: string, args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "color.ui=false", "-c", "core.quotepath=false", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}

function makeRepo(): { repo: string; tempRoot: string } {
  const root = mkdtempSync(join(tmpdir(), "devpilot-merge-"));
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@devpilot.local"]);
  git(repo, ["config", "user.name", "DevPilot Test"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(repo, "a.txt"), "base\n");
  git(repo, ["add", "-A"]);
  git(repo, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"]);
  return { repo, tempRoot: join(root, "temp") };
}

function branchWith(repo: string, branch: string, content: string) {
  git(repo, ["checkout", "-q", "-b", branch]);
  writeFileSync(join(repo, "a.txt"), content);
  git(repo, ["add", "-A"]);
  git(repo, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", branch]);
  git(repo, ["checkout", "-q", "main"]);
}

describe("merge primitives", () => {
  it("lists branches and reports the current branch", async () => {
    const { repo } = makeRepo();
    branchWith(repo, "feature", "feature\n");

    expect(await listBranches(repo)).toEqual(["feature", "main"]);
    expect(await currentBranch(repo)).toBe("main");
    expect(await branchExists(repo, "feature")).toBe(true);
    expect(await branchExists(repo, "nope")).toBe(false);

    git(repo, ["checkout", "-q", "--detach", "HEAD"]);
    expect(await currentBranch(repo)).toBeNull();
  });

  it("merges in place when the target branch is checked out and clean", async () => {
    const { repo, tempRoot } = makeRepo();
    branchWith(repo, "feature", "feature\n");

    const result = await mergeBranch({
      repoPath: repo,
      targetBranch: "main",
      sourceBranch: "feature",
      message: "merge feature",
      tempRoot,
    });

    expect(result).toMatchObject({ ok: true, inPlace: true });
    if (result.ok) expect(result.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(execFileSync("cat", [join(repo, "a.txt")], { encoding: "utf8" })).toBe(
      "feature\n",
    );
  });

  it("refuses to merge into a dirty working tree", async () => {
    const { repo, tempRoot } = makeRepo();
    branchWith(repo, "feature", "feature\n");
    writeFileSync(join(repo, "a.txt"), "uncommitted\n");

    const result = await mergeBranch({
      repoPath: repo,
      targetBranch: "main",
      sourceBranch: "feature",
      message: "merge feature",
      tempRoot,
    });

    expect(result).toEqual({ ok: false, code: "DIRTY_TREE" });
    expect(git(repo, ["status", "--porcelain"])).toContain("a.txt");
    expect(await isDirty(repo)).toBe(true);
  });

  it("merges in a temporary worktree when the target is not checked out", async () => {
    const { repo, tempRoot } = makeRepo();
    branchWith(repo, "feature", "feature\n");
    git(repo, ["checkout", "-q", "-b", "other"]);
    const headBefore = git(repo, ["rev-parse", "HEAD"]);

    const result = await mergeBranch({
      repoPath: repo,
      targetBranch: "main",
      sourceBranch: "feature",
      message: "merge feature",
      tempRoot,
    });

    expect(result).toMatchObject({ ok: true, inPlace: false });
    expect(git(repo, ["rev-parse", "HEAD"])).toBe(headBefore);
    expect(git(repo, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("other");
    expect(existsSync(tempRoot) ? readdirSync(tempRoot) : []).toEqual([]);
    expect(git(repo, ["show", "main:a.txt"])).toBe("feature");
  });

  it("aborts a conflicted merge and restores the branch", async () => {
    const { repo, tempRoot } = makeRepo();
    branchWith(repo, "feature", "feature\n");
    writeFileSync(join(repo, "a.txt"), "main change\n");
    git(repo, ["add", "-A"]);
    git(repo, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "main change"]);
    const mainBefore = git(repo, ["rev-parse", "HEAD"]);

    const result = await mergeBranch({
      repoPath: repo,
      targetBranch: "main",
      sourceBranch: "feature",
      message: "merge feature",
      tempRoot,
    });

    expect(result).toMatchObject({ ok: false, code: "CONFLICT" });
    if (!result.ok) expect(result.files).toContain("a.txt");
    expect(git(repo, ["rev-parse", "HEAD"])).toBe(mainBefore);
    expect(() => git(repo, ["rev-parse", "--verify", "MERGE_HEAD"])).toThrow();
    expect(execFileSync("cat", [join(repo, "a.txt")], { encoding: "utf8" })).toBe(
      "main change\n",
    );
  });

  it("refuses when the target is checked out in another worktree", async () => {
    const { repo, tempRoot } = makeRepo();
    branchWith(repo, "feature", "feature\n");
    branchWith(repo, "release", "release\n");
    const other = join(repo, "..", "release-wt");
    git(repo, ["worktree", "add", "-q", other, "release"]);

    const result = await mergeBranch({
      repoPath: repo,
      targetBranch: "release",
      sourceBranch: "feature",
      message: "merge",
      tempRoot,
    });

    expect(result).toEqual({ ok: false, code: "BRANCH_CHECKED_OUT" });
  });

  it("deletes a merged branch", async () => {
    const { repo, tempRoot } = makeRepo();
    branchWith(repo, "feature", "feature\n");
    await mergeBranch({
      repoPath: repo,
      targetBranch: "main",
      sourceBranch: "feature",
      message: "merge",
      tempRoot,
    });
    await deleteBranch(repo, "feature");
    expect(await branchExists(repo, "feature")).toBe(false);
  });

  it("commits uncommitted worktree changes onto the task branch", async () => {
    const { repo } = makeRepo();
    writeFileSync(join(repo, "a.txt"), "changed\n");

    const commit = await commitAll(repo, "devpilot: abcdef12");

    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(git(repo, ["show", "HEAD:a.txt"])).toBe("changed");
    expect(await commitAll(repo, "again")).toBeNull();
  });

  it("merges a worktree task after committing its changes", async () => {
    const { repo, tempRoot } = makeRepo();
    const worktree = join(repo, "..", "wt-commit");
    await createWorktree({
      repoPath: repo,
      destPath: worktree,
      branch: "devpilot/abcdef12",
      baseRef: "main",
    });
    writeFileSync(join(worktree, "a.txt"), "fixed\n");
    await commitAll(worktree, "devpilot: abcdef12");

    const result = await mergeBranch({
      repoPath: repo,
      targetBranch: "main",
      sourceBranch: "devpilot/abcdef12",
      message: "merge",
      tempRoot,
    });

    expect(result).toMatchObject({ ok: true });
    expect(git(repo, ["show", "main:a.txt"])).toBe("fixed");
  });
});
