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
import { buildMemoryIndex } from "@devpilot/knowledge";

export type MemoryDocKind = "topic" | "postmortem";

export interface MemoryDoc {
  id: string;
  kind: MemoryDocKind;
  title: string;
  summary: string | null;
  tags: string[];
  contentMd: string;
  pinned: boolean;
}

const SUBDIRS: Record<MemoryDocKind, string> = {
  topic: "topics",
  postmortem: "postmortems",
};

export function createMemoryProjection(deps: {
  root: string;
  listMemory: (projectId: string) => Promise<MemoryDoc[]>;
}): MemoryPort {
  return {
    async materialize(projectId: string) {
      const docs = await deps.listMemory(projectId);
      const dir = join(deps.root, projectId);
      if (docs.length === 0) {
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        return null;
      }

      const entries = docs.map((doc) => ({
        id: doc.id,
        kind: doc.kind,
        fileName: `${SUBDIRS[doc.kind]}/${doc.id}.md`,
        title: doc.title,
        summary: doc.summary ?? "",
        tags: doc.tags,
        pinned: doc.pinned,
      }));
      const indexText = buildMemoryIndex(entries);

      mkdirSync(join(dir, "topics"), { recursive: true });
      mkdirSync(join(dir, "postmortems"), { recursive: true });

      for (const doc of docs) {
        const target = join(dir, SUBDIRS[doc.kind], `${doc.id}.md`);
        const temp = `${target}.tmp`;
        writeFileSync(temp, doc.contentMd, "utf8");
        renameSync(temp, target);
      }

      const memoryFile = join(dir, "MEMORY.md");
      writeFileSync(`${memoryFile}.tmp`, indexText, "utf8");
      renameSync(`${memoryFile}.tmp`, memoryFile);

      const keep = new Set(entries.map((entry) => entry.fileName));
      for (const sub of ["topics", "postmortems"]) {
        for (const name of readdirSync(join(dir, sub))) {
          const relative = `${sub}/${name}`;
          if (name.endsWith(".tmp") || (name.endsWith(".md") && !keep.has(relative))) {
            rmSync(join(dir, sub, name));
          }
        }
      }
      for (const name of readdirSync(dir)) {
        if (name.endsWith(".md") && name !== "MEMORY.md") {
          rmSync(join(dir, name));
        }
      }

      return { dir, indexText, entries };
    },
  };
}
