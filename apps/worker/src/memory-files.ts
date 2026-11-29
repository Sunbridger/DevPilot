import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { MemoryPort } from "@devpilot/core";

export interface MemoryDoc {
  id: string;
  title: string;
  summary: string | null;
  tags: string[];
  contentMd: string;
}

export function createMemoryProjection(deps: {
  root: string;
  listApproved: (
    projectId: string,
    limit: number,
  ) => Promise<MemoryDoc[]>;
}): MemoryPort {
  return {
    async materialize(projectId: string) {
      const docs = await deps.listApproved(projectId, 50);
      const dir = join(deps.root, projectId);
      if (docs.length === 0) {
        if (existsSync(dir)) {
          for (const name of readdirSync(dir)) {
            if (name.endsWith(".md") || name.endsWith(".tmp")) {
              rmSync(join(dir, name));
            }
          }
        }
        return null;
      }
      mkdirSync(dir, { recursive: true });

      const entries = docs.map((doc) => ({
        fileName: `${doc.id}.md`,
        title: doc.title,
        summary: doc.summary ?? "",
        tags: doc.tags,
      }));

      for (const doc of docs) {
        const target = join(dir, `${doc.id}.md`);
        const temp = `${target}.tmp`;
        writeFileSync(temp, doc.contentMd, "utf8");
        renameSync(temp, target);
      }

      const keep = new Set(entries.map((entry) => entry.fileName));
      for (const name of readdirSync(dir)) {
        if (name.endsWith(".tmp")) {
          rmSync(join(dir, name));
        } else if (name.endsWith(".md") && !keep.has(name)) {
          rmSync(join(dir, name));
        }
      }

      return { dir, entries };
    },
  };
}
