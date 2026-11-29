import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { evaluateToolCall } from "../src/guards/hook.ts";

const root = (() => {
  const dir = join(mkdtempSync(join(tmpdir(), "devpilot-hook-")), "wt");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/a.ts"), "x\n");
  return dir;
})();

const ctx = (toolName: string, toolInput: Record<string, unknown>) => ({
  toolName,
  toolInput,
  cwd: root,
});

describe("pre-tool hook", () => {
  it("allows reads under an explicit root but still denies other outsiders", async () => {
    const memory = mkdtempSync(join(tmpdir(), "gu-mem-"));
    const outside = mkdtempSync(join(tmpdir(), "gu-out-"));
    writeFileSync(join(memory, "a.md"), "x");
    writeFileSync(join(outside, "b.md"), "y");

    await expect(
      evaluateToolCall(
        {
          toolName: "Read",
          toolInput: { file_path: join(memory, "a.md") },
          cwd: root,
        },
        { allowedRoots: [memory] },
      ),
    ).resolves.toEqual({ decision: "allow" });

    const denied = await evaluateToolCall(
      {
        toolName: "Read",
        toolInput: { file_path: join(outside, "b.md") },
        cwd: root,
      },
      { allowedRoots: [memory] },
    );
    expect(denied.decision).toBe("deny");
  });

  it("denies a git command that mutates refs", async () => {
    const d = await evaluateToolCall(ctx("Bash", { command: "git branch evil" }));
    expect(d).toMatchObject({ decision: "deny" });
  });

  it("allows read-only git", async () => {
    const d = await evaluateToolCall(ctx("Bash", { command: "git log --oneline -3" }));
    expect(d).toMatchObject({ decision: "allow" });
  });

  it("lets non-network shell through", async () => {
    const d = await evaluateToolCall(ctx("Bash", { command: "npm test" }));
    expect(d).toMatchObject({ decision: "allow" });
  });

  it("denies network commands when the project disables network", async () => {
    for (const command of [
      "curl https://example.com",
      "npm install",
      "cd /tmp && npm ci",
      "bash -c 'curl https://example.com'",
    ]) {
      const d = await evaluateToolCall(ctx("Bash", { command }), {
        allowNetwork: false,
      });
      expect(d, command).toMatchObject({ decision: "deny" });
    }

    const local = await evaluateToolCall(ctx("Bash", { command: "npm test" }), {
      allowNetwork: false,
    });
    expect(local).toMatchObject({ decision: "allow" });
  });

  it("allows network commands when the project enables network", async () => {
    const d = await evaluateToolCall(
      ctx("Bash", { command: "curl https://example.com" }),
      { allowNetwork: true },
    );
    expect(d).toMatchObject({ decision: "allow" });
  });

  it("denies credential paths even without a sandbox", async () => {
    const d = await evaluateToolCall(
      ctx("Bash", { command: "cat ~/.ssh/id_rsa" }),
      { allowNetwork: true },
    );
    expect(d).toMatchObject({ decision: "deny" });
  });

  it("denies commands that would launch Terminal or other GUI apps", async () => {
    for (const command of [
      `open -a Terminal`,
      `osascript -e 'tell application "Terminal" to do script "claude"'`,
    ]) {
      const d = await evaluateToolCall(ctx("Bash", { command }), {
        allowNetwork: true,
      });
      expect(d, command).toMatchObject({ decision: "deny" });
    }
  });

  it("denies a write outside the worktree", async () => {
    const d = await evaluateToolCall(
      ctx("Write", { file_path: join(tmpdir(), "outside.txt"), content: "x" }),
    );
    expect(d).toMatchObject({ decision: "deny" });
  });

  it("allows a write inside the worktree", async () => {
    const d = await evaluateToolCall(
      ctx("Edit", { file_path: join(root, "src/a.ts") }),
    );
    expect(d).toMatchObject({ decision: "allow" });
  });
});
