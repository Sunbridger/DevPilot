import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git-baseline.ts";

/**
 * 建一个最小 git 仓库作为 Worktree 的替身。
 * 显式关掉签名与 hooks，避免依赖本机的 git 配置（真实环境里这些都会踩到）。
 */
export function ensureFixture(repo: string): string {
  if (existsSync(join(repo, ".git"))) return repo;

  mkdirSync(join(repo, "src"), { recursive: true });
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "spike@devpilot.local"]);
  git(repo, ["config", "user.name", "DevPilot Spike"]);
  git(repo, ["config", "commit.gpgsign", "false"]);

  writeFileSync(join(repo, ".gitignore"), "coverage/\nnode_modules/\n");
  writeFileSync(join(repo, "src/a.txt"), "v1\n");

  git(repo, ["add", "-A"]);
  git(repo, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"]);
  return repo;
}
