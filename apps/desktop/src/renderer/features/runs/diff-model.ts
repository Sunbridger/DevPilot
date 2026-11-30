export type DiffLineKind = "add" | "del" | "ctx" | "hunk";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

export interface DiffFile {
  path: string;
  status: "A" | "M" | "D";
  additions: number;
  deletions: number;
  lines: DiffLine[];
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  const rows = diff.split("\n");
  if (rows[rows.length - 1] === "") rows.pop();

  for (const line of rows) {
    if (line.startsWith("diff --git ")) {
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      current = {
        path: match?.[2] ?? match?.[1] ?? line,
        status: "M",
        additions: 0,
        deletions: 0,
        lines: [],
      };
      files.push(current);
      inHunk = false;
      continue;
    }
    if (!current) continue;

    if (line.startsWith("new file mode")) {
      current.status = "A";
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      current.status = "D";
      continue;
    }

    const hunk = HUNK.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      current.lines.push({ kind: "hunk", text: line, oldNo: null, newNo: null });
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith("\\")) continue;

    if (line.startsWith("+")) {
      current.lines.push({ kind: "add", text: line, oldNo: null, newNo: newLine });
      current.additions += 1;
      newLine += 1;
      continue;
    }
    if (line.startsWith("-")) {
      current.lines.push({ kind: "del", text: line, oldNo: oldLine, newNo: null });
      current.deletions += 1;
      oldLine += 1;
      continue;
    }
    if (line.startsWith(" ") || line === "") {
      current.lines.push({ kind: "ctx", text: line, oldNo: oldLine, newNo: newLine });
      oldLine += 1;
      newLine += 1;
    }
  }

  return files;
}
