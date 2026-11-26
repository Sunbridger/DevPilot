import type { DbHandle } from "@devpilot/db";

export interface KnowledgeDocInput {
  id: string;
  projectId?: string | null;
  issueId?: string | null;
  taskId?: string | null;
  title: string;
  summary: string;
  contentMd: string;
  kind: string;
  status: "draft" | "approved" | "archived";
  tags: string[];
  rootCauseConfidence: "verified" | "suspected";
}

export interface KnowledgeHit {
  id: string;
  title: string;
  summary: string;
}

/** 转成 FTS5 短语查询，避免用户输入被当作语法 */
function toMatchQuery(query: string): string {
  return `"${query.replace(/"/g, '""')}"`;
}

export class KnowledgeStore {
  constructor(private readonly d: DbHandle) {}

  async save(doc: KnowledgeDocInput, now = Date.now()): Promise<void> {
    this.d.sqlite
      .prepare(
        `INSERT INTO knowledge_documents
           (id, issue_id, task_id, project_id, title, kind, status, content_md,
            summary, tags, root_cause_confidence, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           kind = excluded.kind,
           status = excluded.status,
           content_md = excluded.content_md,
           summary = excluded.summary,
           tags = excluded.tags,
           root_cause_confidence = excluded.root_cause_confidence,
           updated_at = excluded.updated_at`,
      )
      .run(
        doc.id,
        doc.issueId ?? null,
        doc.taskId ?? null,
        doc.projectId ?? null,
        doc.title,
        doc.kind,
        doc.status,
        doc.contentMd,
        doc.summary,
        JSON.stringify(doc.tags),
        doc.rootCauseConfidence,
        now,
        now,
      );
  }

  async updateContent(id: string, contentMd: string, now = Date.now()): Promise<void> {
    this.d.sqlite
      .prepare(
        "UPDATE knowledge_documents SET content_md = ?, updated_at = ? WHERE id = ?",
      )
      .run(contentMd, now, id);
  }

  async search(input: {
    projectId: string;
    query: string;
    limit?: number;
  }): Promise<KnowledgeHit[]> {
    if (input.query.trim() === "") return [];

    const rows = this.d.sqlite
      .prepare(
        `SELECT d.id, d.title, d.summary
           FROM knowledge_fts
           JOIN knowledge_documents d ON d.rowid = knowledge_fts.rowid
          WHERE knowledge_fts MATCH ?
            AND d.status = 'approved'
            AND d.project_id = ?
          ORDER BY rank
          LIMIT ?`,
      )
      .all(toMatchQuery(input.query), input.projectId, input.limit ?? 3) as Array<{
      id: string;
      title: string;
      summary: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      summary: row.summary,
    }));
  }
}
