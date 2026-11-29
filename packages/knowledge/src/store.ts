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
  sourceIds?: string[];
  supersededBy?: string | null;
  pinned?: boolean;
}

export interface KnowledgeHit {
  id: string;
  title: string;
  summary: string;
}

export interface KnowledgeDoc extends KnowledgeDocInput {
  issueId: string | null;
  taskId: string | null;
  projectId: string | null;
  projectName: string | null;
  issueTitle: string | null;
  sourceIds: string[];
  supersededBy: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface KnowledgeListRow {
  id: string;
  title: string;
  summary: string | null;
  status: "draft" | "approved" | "archived";
  projectId: string | null;
  projectName: string | null;
  issueId: string | null;
  issueTitle: string | null;
  taskId: string | null;
  rootCauseConfidence: "verified" | "suspected";
  tags: string[];
  sourceIds: string[];
  supersededBy: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

function parseTags(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === "string")
      : [];
  } catch {
    return [];
  }
}

function mapDoc(row: Record<string, unknown>): KnowledgeDoc {
  return {
    id: String(row.id),
    issueId: row.issue_id ? String(row.issue_id) : null,
    taskId: row.task_id ? String(row.task_id) : null,
    projectId: row.project_id ? String(row.project_id) : null,
    title: String(row.title),
    kind: String(row.kind),
    status: String(row.status) as KnowledgeDocInput["status"],
    contentMd: String(row.content_md ?? ""),
    summary: String(row.summary ?? ""),
    tags: parseTags(row.tags),
    rootCauseConfidence:
      row.root_cause_confidence === "verified" ? "verified" : "suspected",
    projectName: row.project_name ? String(row.project_name) : null,
    issueTitle: row.issue_title ? String(row.issue_title) : null,
    sourceIds: parseTags(row.source_ids),
    supersededBy: row.superseded_by ? String(row.superseded_by) : null,
    pinned: Boolean(row.pinned),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapListRow(row: Record<string, unknown>): KnowledgeListRow {
  return {
    id: String(row.id),
    title: String(row.title),
    summary: row.summary === null || row.summary === undefined
      ? null
      : String(row.summary),
    status: String(row.status) as KnowledgeListRow["status"],
    projectId: row.project_id ? String(row.project_id) : null,
    projectName: row.project_name ? String(row.project_name) : null,
    issueId: row.issue_id ? String(row.issue_id) : null,
    issueTitle: row.issue_title ? String(row.issue_title) : null,
    taskId: row.task_id ? String(row.task_id) : null,
    rootCauseConfidence:
      row.root_cause_confidence === "verified" ? "verified" : "suspected",
    tags: parseTags(row.tags),
    sourceIds: parseTags(row.source_ids),
    supersededBy: row.superseded_by ? String(row.superseded_by) : null,
    pinned: Boolean(row.pinned),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

const DOC_SELECT = `
  SELECT d.*, p.name AS project_name, i.title AS issue_title
    FROM knowledge_documents d
    LEFT JOIN projects p ON p.id = d.project_id
    LEFT JOIN issues i ON i.id = d.issue_id
`;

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
            summary, tags, root_cause_confidence, source_ids, superseded_by,
            pinned, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           kind = excluded.kind,
           status = excluded.status,
           content_md = excluded.content_md,
           summary = excluded.summary,
           tags = excluded.tags,
           root_cause_confidence = excluded.root_cause_confidence,
           source_ids = excluded.source_ids,
           superseded_by = excluded.superseded_by,
           pinned = excluded.pinned,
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
        JSON.stringify(doc.sourceIds ?? []),
        doc.supersededBy ?? null,
        doc.pinned === true ? 1 : 0,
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

  get(id: string): KnowledgeDoc | null {
    const row = this.d.sqlite
      .prepare(`${DOC_SELECT} WHERE d.id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapDoc(row) : null;
  }

  forTask(taskId: string): KnowledgeDoc | null {
    const row = this.d.sqlite
      .prepare(
        `${DOC_SELECT} WHERE d.task_id = ? AND d.kind = 'postmortem'
         ORDER BY d.updated_at DESC LIMIT 1`,
      )
      .get(taskId) as Record<string, unknown> | undefined;
    return row ? mapDoc(row) : null;
  }

  list(input: {
    projectId?: string;
    status?: KnowledgeDocInput["status"];
  }): KnowledgeListRow[] {
    const rows = this.d.sqlite
      .prepare(
        `${DOC_SELECT}
          WHERE (? IS NULL OR d.project_id = ?)
            AND (? IS NULL OR d.status = ?)
          ORDER BY d.updated_at DESC`,
      )
      .all(
        input.projectId ?? null,
        input.projectId ?? null,
        input.status ?? null,
        input.status ?? null,
      ) as Record<string, unknown>[];
    return rows.map(mapListRow);
  }

  listApproved(projectId: string, limit = 50): KnowledgeDoc[] {
    const rows = this.d.sqlite
      .prepare(
        `${DOC_SELECT}
          WHERE d.project_id = ? AND d.status = 'approved'
          ORDER BY d.updated_at DESC LIMIT ?`,
      )
      .all(projectId, limit) as Record<string, unknown>[];
    return rows.map(mapDoc);
  }

  updateDoc(
    id: string,
    patch: {
      title?: string;
      summary?: string;
      contentMd?: string;
      tags?: string[];
    },
    now = Date.now(),
  ): boolean {
    const sets: string[] = ["updated_at = ?"];
    const values: unknown[] = [now];
    if (patch.title !== undefined) {
      sets.push("title = ?");
      values.push(patch.title);
    }
    if (patch.summary !== undefined) {
      sets.push("summary = ?");
      values.push(patch.summary);
    }
    if (patch.contentMd !== undefined) {
      sets.push("content_md = ?");
      values.push(patch.contentMd);
    }
    if (patch.tags !== undefined) {
      sets.push("tags = ?");
      values.push(JSON.stringify(patch.tags));
    }
    const res = this.d.sqlite
      .prepare(`UPDATE knowledge_documents SET ${sets.join(", ")} WHERE id = ?`)
      .run(...values, id);
    return res.changes === 1;
  }

  setStatus(
    id: string,
    status: KnowledgeDocInput["status"],
    now = Date.now(),
  ): boolean {
    const res = this.d.sqlite
      .prepare(
        "UPDATE knowledge_documents SET status = ?, updated_at = ? WHERE id = ?",
      )
      .run(status, now, id);
    return res.changes === 1;
  }

  delete(id: string): boolean {
    const res = this.d.sqlite
      .prepare("DELETE FROM knowledge_documents WHERE id = ?")
      .run(id);
    return res.changes === 1;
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
