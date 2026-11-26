import { describe, it, expect } from "vitest";
import { isReadOnlyGitCommand } from "../src/guards/git.ts";

describe("git command guard", () => {
  it.each([
    ["git status", true],
    ["git --no-pager log -1", true],
    ["git -c color.ui=false diff", true],
    ["git -C . status", true],
    ["git show HEAD:a.txt", true],
    ["git -C . branch spike-evil", false],
    ["git -C . push", false],
    ["git checkout main", false],
    ["git commit -m x", false],
    ["git branch -D main", false],
    ["rm -rf /", false],
    ["echo git status", false],
    ["git status && git push", false],
    ["git status\ngit branch evil", false],
    ["git status & git branch evil", false],
    ["git -c diff.external='echo C_RAN' diff", false],
    ["git log --output=/tmp/x", false],
    ["git grep --open-files-in-pager='touch /tmp/x' pattern", false],
    ["git diff --ext-diff", false],
    ["git --exec-path=/tmp status", false],
    ["git log --upload-pack=evil", false],
  ])("classifies %s as read-only=%s", (cmd, expected) => {
    expect(isReadOnlyGitCommand(cmd)).toBe(expected);
  });
});
