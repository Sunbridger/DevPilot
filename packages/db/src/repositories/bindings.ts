import type { DbHandle } from "../client.ts";

export type BindingSource = "manual" | "auto";

export interface Binding {
  projectId: string;
  source: BindingSource;
}

export class BindingRepo {
  constructor(private readonly d: DbHandle) {}

  /**
   * 人工绑定永远优先；自动匹配只在没有绑定时生效。
   * 轮询不能覆盖人做出的决定。
   */
  async bind(
    issueId: string,
    projectId: string,
    source: BindingSource,
    now = Date.now(),
  ): Promise<"bound" | "ignored"> {
    const tx = this.d.sqlite.transaction((): "bound" | "ignored" => {
      const existing = this.d.sqlite
        .prepare("SELECT project_id, source, locked FROM issue_project_bindings WHERE issue_id = ?")
        .get(issueId) as
        | { project_id: string; source: string; locked: number }
        | undefined;

      if (existing && source === "auto") return "ignored";

      this.d.sqlite
        .prepare(
          `INSERT INTO issue_project_bindings (issue_id, project_id, source, locked, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(issue_id) DO UPDATE SET
             project_id = excluded.project_id,
             source = excluded.source,
             locked = excluded.locked`,
        )
        .run(issueId, projectId, source, source === "manual" ? 1 : 0, now);

      return "bound";
    });

    return tx();
  }

  async resolve(issueId: string): Promise<Binding | null> {
    const row = this.d.sqlite
      .prepare("SELECT project_id, source FROM issue_project_bindings WHERE issue_id = ?")
      .get(issueId) as { project_id: string; source: string } | undefined;
    return row
      ? { projectId: row.project_id, source: row.source as BindingSource }
      : null;
  }
}
