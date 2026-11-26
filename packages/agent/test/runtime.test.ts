import { describe, it, expect } from "vitest";
import { runAgent } from "../src/runtime.ts";
import type { AgentRunRequest } from "../src/types.ts";

const req: AgentRunRequest = {
  taskId: "t1",
  phase: "plan",
  cwd: "/tmp",
  prompt: "hi",
  limits: { maxTurns: 2, maxBudgetUsd: 0.1, timeoutMs: 5_000 },
};

function fakeQuery(messages: unknown[]) {
  return async function* () {
    for (const message of messages) yield message;
  };
}

describe("agent runtime version gate", () => {
  it("rejects as soon as an unsupported CLI version is seen", async () => {
    const queryFn = fakeQuery([
      {
        type: "system",
        subtype: "init",
        session_id: "s1",
        claude_code_version: "2.1.100",
      },
      { type: "result", subtype: "success", total_cost_usd: 0 },
    ]);

    await expect(
      runAgent(req, () => {}, { queryFn: queryFn as never }),
    ).rejects.toThrow(/CLI_TOO_OLD/);
  });

  it("returns result metadata when the SDK throws after a result event", async () => {
    const queryFn = async function* () {
      yield {
        type: "system",
        subtype: "init",
        session_id: "s3",
        claude_code_version: "2.1.332",
      };
      yield {
        type: "result",
        subtype: "error_max_turns",
        total_cost_usd: 0.03,
        usage: {
          input_tokens: 100,
          output_tokens: 40,
          cache_read_input_tokens: 10,
          cache_creation_input_tokens: 0,
        },
      };
      throw new Error(
        "Claude Code returned an error result: Reached maximum number of turns (8)",
      );
    };

    const result = await runAgent(req, () => {}, {
      queryFn: queryFn as never,
    });

    expect(result.sessionId).toBe("s3");
    expect(result.subtype).toBe("error_max_turns");
    expect(result.costUsd).toBe(0.03);
    expect(result.usage?.totalTokens).toBe(150);
    expect(result.errorMessage).toMatch(/maximum number of turns/);
  });

  it("returns the session result for a supported version", async () => {
    const queryFn = fakeQuery([
      {
        type: "system",
        subtype: "init",
        session_id: "s2",
        claude_code_version: "2.1.332",
      },
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "ok" }] },
      },
      {
        type: "result",
        subtype: "success",
        total_cost_usd: 0.02,
        result: "ok",
      },
    ]);

    const events: string[] = [];
    const result = await runAgent(
      req,
      (e) => events.push(e.kind),
      { queryFn: queryFn as never },
    );

    expect(result.sessionId).toBe("s2");
    expect(result.subtype).toBe("success");
    expect(result.costUsd).toBe(0.02);
    expect(events).toContain("session_started");
    expect(events).toContain("assistant_text");
    expect(events).toContain("result");
  });
});
