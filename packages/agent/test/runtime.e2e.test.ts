import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { runAgent } from "../src/runtime.ts";
import type { AgentEvent } from "../src/types.ts";

const enabled =
  process.env.DEV_PILOT_E2E === "1" &&
  Boolean(process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY);

describe.skipIf(!enabled)("agent runtime e2e", () => {
  it(
    "runs a read-only session against a real project",
    async () => {
      const cwd = mkdtempSync(join(tmpdir(), "devpilot-e2e-"));
      writeFileSync(join(cwd, "answer.txt"), "RUNTIME_OK\n");

      const events: AgentEvent[] = [];
      const result = await runAgent(
        {
          taskId: "t-e2e",
          phase: "plan",
          cwd,
          prompt:
            "Read answer.txt in the current directory and reply with its exact content.",
          limits: { maxTurns: 3, maxBudgetUsd: 0.2, timeoutMs: 120_000 },
        },
        (e) => events.push(e),
      );

      expect(result.sessionId).toBeTruthy();
      expect(result.claudeCodeVersion).toMatch(/^2\./);
      expect(events.some((e) => e.kind === "tool_use")).toBe(true);
      expect(JSON.stringify(events)).toContain("RUNTIME_OK");
    },
    180_000,
  );
});
