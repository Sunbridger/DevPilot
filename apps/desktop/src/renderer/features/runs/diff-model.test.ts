import { describe, expect, it } from "vitest";
import { parseDiff } from "./diff-model.ts";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -12,3 +12,4 @@ function x
 context
-old line
+new line
+added line
\\ No newline at end of file
`;

describe("parseDiff", () => {
  it("tracks old and new line numbers from the hunk header", () => {
    const [file] = parseDiff(DIFF);
    expect(file).toBeDefined();
    expect(file!.status).toBe("M");
    expect(file!.additions).toBe(2);
    expect(file!.deletions).toBe(1);

    const content = file!.lines.filter((line) => line.kind !== "hunk");
    expect(content.map((line) => [line.kind, line.oldNo, line.newNo])).toEqual([
      ["ctx", 12, 12],
      ["del", 13, null],
      ["add", null, 13],
      ["add", null, 14],
    ]);
  });

  it("keeps hunk headers as quiet separators", () => {
    const [file] = parseDiff(DIFF);
    expect(file!.lines[0]).toMatchObject({ kind: "hunk", oldNo: null, newNo: null });
  });

  it("marks added and deleted files", () => {
    const added = parseDiff(`diff --git a/new.ts b/new.ts
new file mode 100644
--- /dev/null
+++ b/new.ts
@@ -0,0 +1,1 @@
+hello
`)[0]!;
    expect(added.status).toBe("A");
    expect(added.additions).toBe(1);

    const deleted = parseDiff(`diff --git a/old.ts b/old.ts
deleted file mode 100644
--- a/old.ts
+++ /dev/null
@@ -1,1 +0,0 @@
-goodbye
`)[0]!;
    expect(deleted.status).toBe("D");
    expect(deleted.deletions).toBe(1);
  });

  it("returns no files for an empty diff", () => {
    expect(parseDiff("")).toEqual([]);
  });
});
