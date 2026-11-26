import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  ProjectError,
  checkProjectHealth,
  registerProject,
} from "../src/project.ts";

const NOW = 1_760_000_000_000;

function git(cwd: string, args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "color.ui=false", "-c", "core.quotepath=false", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}

function makeRepo(name: string): string {
  const dir = join(mkdtempSync(join(tmpdir(), "devpilot-proj-")), name);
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

function fakeStore() {
  const rows: unknown[] = [];
  return {
    rows,
    insert: async (row: unknown) => {
      rows.push(row);
    },
  };
}

describe("project registration", () => {
  it("rejects a directory that is not a git repository", async () => {
    const plain = mkdtempSync(join(tmpdir(), "devpilot-plain-"));
    await expect(
      registerProject(
        { name: "x", path: plain },
        { store: fakeStore(), reservedDir: join(tmpdir(), "reserved"), now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: "NOT_A_GIT_REPO" });
  });

  it("rejects a path inside the app data directory", async () => {
    const reserved = mkdtempSync(join(tmpdir(), "devpilot-reserved-"));
    const inside = join(reserved, "worktrees");
    mkdirSync(inside, { recursive: true });
    await expect(
      registerProject(
        { name: "x", path: inside },
        { store: fakeStore(), reservedDir: reserved, now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: "PATH_RESERVED" });
  });

  it("stores the canonical path for a valid repo", async () => {
    const repo = makeRepo("valid");
    const store = fakeStore();

    const project = await registerProject(
      { name: "管理后台", path: repo },
      { store, reservedDir: join(tmpdir(), "reserved"), now: () => NOW },
    );

    expect(project.path).toBe(realpathSync.native(repo));
    expect(store.rows).toHaveLength(1);
  });
});

describe("project health", () => {
  it("reports a dirty repo without modifying it", async () => {
    const repo = makeRepo("dirty");
    writeFileSync(join(repo, "dirty.txt"), "x\n");

    const health = await checkProjectHealth({ path: repo, now: () => NOW });

    expect(health.hasUncommittedChanges).toBe(true);
    expect(health.currentBranch).toBe("main");
    expect(health.headCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(git(repo, ["status", "--porcelain"])).toBe("?? dirty.txt");
  });

  it("reports a missing path instead of throwing", async () => {
    const health = await checkProjectHealth({
      path: join(tmpdir(), "definitely-missing-devpilot"),
      now: () => NOW,
    });
    expect(health.pathExists).toBe(false);
    expect(health.isGitRepo).toBe(false);
  });
});

describe("project errors", () => {
  it("carries a stable code", () => {
    expect(new ProjectError("NOT_A_GIT_REPO").code).toBe("NOT_A_GIT_REPO");
  });
});
