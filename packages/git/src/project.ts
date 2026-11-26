import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { gitExec } from "./exec.ts";

export type ProjectErrorCode =
  | "NOT_A_GIT_REPO"
  | "PATH_RESERVED"
  | "PATH_MISSING";

export class ProjectError extends Error {
  readonly code: ProjectErrorCode;

  constructor(code: ProjectErrorCode) {
    super(code);
    this.name = "ProjectError";
    this.code = code;
  }
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  defaultBranch: string;
  gitUrl?: string;
  commands: Record<string, string[]>;
  allowBash?: boolean;
  allowNetwork?: boolean;
  useWorktree?: boolean;
  createdAt: number;
}

export interface RegisterProjectInput {
  name: string;
  path: string;
  gitUrl?: string;
  defaultBranch?: string;
  commands?: Record<string, string[]>;
  allowBash?: boolean;
  allowNetwork?: boolean;
  useWorktree?: boolean;
}

export interface ProjectStore {
  insert(project: ProjectRecord): Promise<void>;
}

export interface ProjectHealth {
  pathExists: boolean;
  isGitRepo: boolean;
  hasUncommittedChanges: boolean;
  currentBranch: string | null;
  headCommit: string | null;
  checkedAt: number;
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel));
}

function canonicalOrResolved(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

export async function registerProject(
  input: RegisterProjectInput,
  deps: {
    store: ProjectStore;
    reservedDir: string;
    now?: () => number;
  },
): Promise<ProjectRecord> {
  if (!existsSync(input.path)) throw new ProjectError("PATH_MISSING");

  const realPath = realpathSync.native(input.path);
  const reserved = canonicalOrResolved(deps.reservedDir);
  if (isInside(reserved, realPath)) throw new ProjectError("PATH_RESERVED");

  try {
    await gitExec(realPath, ["rev-parse", "--git-dir"]);
  } catch {
    throw new ProjectError("NOT_A_GIT_REPO");
  }

  const project: ProjectRecord = {
    id: `proj_${createHash("sha256").update(realPath).digest("hex").slice(0, 16)}`,
    name: input.name,
    path: realPath,
    defaultBranch: input.defaultBranch ?? "main",
    gitUrl: input.gitUrl,
    commands: input.commands ?? {},
    allowBash: input.allowBash ?? true,
    allowNetwork: input.allowNetwork ?? true,
    useWorktree: input.useWorktree ?? false,
    createdAt: (deps.now ?? Date.now)(),
  };

  await deps.store.insert(project);
  return project;
}

export async function checkProjectHealth(input: {
  path: string;
  now?: () => number;
}): Promise<ProjectHealth> {
  const now = (input.now ?? Date.now)();
  const base: ProjectHealth = {
    pathExists: existsSync(input.path),
    isGitRepo: false,
    hasUncommittedChanges: false,
    currentBranch: null,
    headCommit: null,
    checkedAt: now,
  };
  if (!base.pathExists) return base;

  try {
    await gitExec(input.path, ["rev-parse", "--git-dir"]);
  } catch {
    return base;
  }
  base.isGitRepo = true;

  const status = await gitExec(input.path, ["status", "--porcelain"]);
  base.hasUncommittedChanges = status.length > 0;

  const branch = await gitExec(input.path, ["rev-parse", "--abbrev-ref", "HEAD"]);
  base.currentBranch = branch === "HEAD" ? null : branch;

  base.headCommit = await gitExec(input.path, ["rev-parse", "HEAD"]);
  return base;
}
