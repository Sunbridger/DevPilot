import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  createWorkerAgentRunner,
  resolveClaudeExecutable,
} from "../src/agent-runner.ts";
import type { AgentRunRequest, AgentRunResult } from "@devpilot/agent";

const REQUEST: AgentRunRequest = {
  taskId: "t1",
  phase: "summary",
  cwd: "/tmp/wt",
  prompt: "p",
  limits: { maxTurns: 1, maxBudgetUsd: 0.1, timeoutMs: 1000 },
};

function result(): AgentRunResult {
  return { sessionId: "s1", subtype: "success", costUsd: 0 };
}

describe("worker agent runner", () => {
  it("injects the packed CLI path into every phase", async () => {
    const seen: AgentRunRequest[] = [];
    const run = createWorkerAgentRunner({
      runAgent: async (req) => {
        seen.push(req);
        return result();
      },
      executablePath: "/bin/claude",
    });

    await run(REQUEST, () => ({}));

    expect(seen[0]?.executablePath).toBe("/bin/claude");
  });

  it("leaves the path undefined when no CLI binary exists", async () => {
    const seen: AgentRunRequest[] = [];
    const run = createWorkerAgentRunner({
      runAgent: async (req) => {
        seen.push(req);
        return result();
      },
    });

    await run(REQUEST, () => ({}));

    expect(seen[0]?.executablePath).toBeUndefined();
  });

  it("reports the CLI version once a session starts", async () => {
    const versions: string[] = [];
    const run = createWorkerAgentRunner({
      runAgent: async () => ({ ...result(), claudeCodeVersion: "2.1.314" }),
      onVersion: (version) => versions.push(version),
    });

    await run(REQUEST, () => ({}));

    expect(versions).toEqual(["2.1.314"]);
  });

  it("resolves the executable from env or the packed resources path", () => {
    const dir = mkdtempSync(join(tmpdir(), "pm-bin-"));
    const bin = join(dir, "claude");
    writeFileSync(bin, "");
    expect(resolveClaudeExecutable({ DEV_PILOT_CLAUDE_BIN: bin }, "/none")).toBe(
      bin,
    );

    const resources = mkdtempSync(join(tmpdir(), "pm-res-"));
    const packed = join(
      resources,
      "app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude",
    );
    mkdirSync(join(packed, ".."), { recursive: true });
    writeFileSync(packed, "");
    expect(resolveClaudeExecutable({}, resources)).toBe(packed);
    expect(resolveClaudeExecutable({}, join(resources, "missing"))).toBe(
      undefined,
    );
  });
});
