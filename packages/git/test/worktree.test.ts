import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  createWorktree,
  fetchCommit,
  inspectWorktree,
  removeWorktree,
  resolveCommit,
} from "../src/index.ts";

function git(cwd: string, args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "color.ui=false", "-c", "core.quotepath=false", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}

function makeRepo(name = "repo"): string {
  const dir = join(mkdtempSync(join(tmpdir(), "devpilot-")), name);
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "test@devpilot.local"]);
  git(dir, ["config", "user.name", "DevPilot Test"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(dir, "a.txt"), "v1\n");
  git(dir, ["add", "-A"]);
  git(dir, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"]);
  return dir;
}

describe("worktree manager", () => {
  it("creates a worktree for a repo path containing spaces and unicode", async () => {
    const repo = makeRepo("repo with space 中文");
    const dest = join(repo, "..", "wt 1");

    const wt = await createWorktree({
      repoPath: repo,
      destPath: dest,
      branch: "devpilot/t1",
      baseRef: "HEAD",
    });

    expect(wt.path).toBe(dest);
    expect(await inspectWorktree(dest)).toMatchObject({ state: "complete" });
  });

  it("falls back to the local branch when the repo has no remote", async () => {
    const repo = makeRepo("no-remote");
    const dest = join(repo, "..", "wt2");

    const wt = await createWorktree({
      repoPath: repo,
      destPath: dest,
      branch: "devpilot/t2",
      baseRef: "origin/main",
    });

    expect(wt.baseCommit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("does not touch the source repo working tree", async () => {
    const repo = makeRepo("dirty");
    writeFileSync(join(repo, "dirty.txt"), "x\n");

    await createWorktree({
      repoPath: repo,
      destPath: join(repo, "..", "wt3"),
      branch: "devpilot/t3",
      baseRef: "HEAD",
    });

    expect(git(repo, ["status", "--porcelain"])).toBe("?? dirty.txt");
  });

  it("reports absent for a missing directory", async () => {
    const repo = makeRepo("absent");
    expect(await inspectWorktree(join(repo, "..", "nope"))).toEqual({
      state: "absent",
    });
  });

  it("reuses an existing complete worktree instead of failing", async () => {
    const repo = makeRepo("reuse");
    const dest = join(repo, "..", "wt5");
    const first = await createWorktree({
      repoPath: repo,
      destPath: dest,
      branch: "devpilot/t5",
      baseRef: "HEAD",
    });
    const again = await createWorktree({
      repoPath: repo,
      destPath: dest,
      branch: "devpilot/t5",
      baseRef: "HEAD",
    });
    expect(again.path).toBe(dest);
    expect(again.baseCommit).toBe(first.baseCommit);
  });

  it("creates a worktree when the repo is on a detached HEAD", async () => {
    const repo = makeRepo("detached");
    git(repo, ["checkout", "--detach"]);
    const wt = await createWorktree({
      repoPath: repo,
      destPath: join(repo, "..", "wt6"),
      branch: "devpilot/t6",
      baseRef: "main",
    });
    expect(wt.baseCommit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("reuses an existing devpilot branch instead of failing", async () => {
    const repo = makeRepo("existing-branch");
    git(repo, ["branch", "devpilot/t7"]);
    const wt = await createWorktree({
      repoPath: repo,
      destPath: join(repo, "..", "wt7"),
      branch: "devpilot/t7",
      baseRef: "HEAD",
    });
    expect(wt.branch).toBe("devpilot/t7");
  });

  it("removes a worktree and its lock", async () => {
    const repo = makeRepo("remove");
    const dest = join(repo, "..", "wt8");
    await createWorktree({
      repoPath: repo,
      destPath: dest,
      branch: "devpilot/t8",
      baseRef: "HEAD",
    });
    await removeWorktree(dest);
    expect(await inspectWorktree(dest)).toEqual({ state: "absent" });
  });

  it("resolves a local commit and rejects an unknown one", async () => {
    const repo = makeRepo("resolve");
    const head = await resolveCommit(repo, "HEAD");
    expect(head).toMatch(/^[0-9a-f]{40}$/);
    expect(await resolveCommit(repo, "0000000000000000000000000000000000000000")).toBeNull();
  });

  it("fetches a commit by sha and verifies it afterwards", async () => {
    const calls: string[][] = [];
    const fakeExec = async (_cwd: string, args: string[]) => {
      calls.push(args);
      return "0123456789abcdef0123456789abcdef01234567";
    };

    await expect(fetchCommit("/tmp/repo", "abc1234", fakeExec as never)).resolves.toBe(true);
    expect(calls).toEqual([
      ["fetch", "--no-tags", "origin", "abc1234"],
      ["rev-parse", "--verify", "abc1234^{commit}"],
    ]);
  });

  it("returns false when the sha cannot be fetched", async () => {
    const fakeExec = async (_cwd: string, args: string[]) => {
      if (args[0] === "fetch") throw new Error("not found");
      throw new Error("not found");
    };
    await expect(fetchCommit("/tmp/repo", "deadbeef", fakeExec as never)).resolves.toBe(false);
  });

  it("rejects an unresolvable base ref", async () => {
    const repo = makeRepo("bad-ref");
    await expect(
      createWorktree({
        repoPath: repo,
        destPath: join(repo, "..", "wt4"),
        branch: "devpilot/t4",
        baseRef: "no/such/ref",
      }),
    ).rejects.toThrow(/BASE_REF_UNRESOLVED/);
  });
});
