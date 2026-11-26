import { eq } from "drizzle-orm";
import type { DbHandle } from "../client.ts";
import { projects } from "../schema-projects.ts";

export interface ProjectRow {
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

export class ProjectRepo {
  constructor(private readonly d: DbHandle) {}

  async insert(project: ProjectRow, now = Date.now()): Promise<void> {
    this.d.sqlite
      .prepare(
        `INSERT INTO projects
           (id, name, path, git_url, default_branch, commands,
            allow_bash, allow_network, use_worktree, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           path = excluded.path,
           git_url = excluded.git_url,
           default_branch = excluded.default_branch,
           commands = excluded.commands,
           allow_bash = excluded.allow_bash,
           allow_network = excluded.allow_network,
           use_worktree = excluded.use_worktree,
           updated_at = excluded.updated_at`,
      )
      .run(
        project.id,
        project.name,
        project.path,
        project.gitUrl ?? null,
        project.defaultBranch,
        JSON.stringify(project.commands),
        project.allowBash === false ? 0 : 1,
        project.allowNetwork === false ? 0 : 1,
        project.useWorktree === true ? 1 : 0,
        project.createdAt || now,
        now,
      );
  }

  async get(id: string) {
    return (
      this.d.db.select().from(projects).where(eq(projects.id, id)).get() ?? null
    );
  }

  async list() {
    return this.d.db.select().from(projects).all();
  }
}
