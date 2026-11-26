import { describe, it, expect } from "vitest";
import { toAgentEvents } from "../src/messages.ts";

describe("sdk message normalization", () => {
  it("maps init to session_started with the CLI version", () => {
    const events = toAgentEvents({
      type: "system",
      subtype: "init",
      session_id: "s1",
      claude_code_version: "2.1.332",
    });
    expect(events).toEqual([
      {
        kind: "session_started",
        payload: { sessionId: "s1", claudeCodeVersion: "2.1.332" },
      },
    ]);
  });

  it("maps assistant text and tool_use blocks", () => {
    const events = toAgentEvents({
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "hi" },
          { type: "tool_use", name: "Read", input: { file_path: "/a" } },
        ],
      },
    });
    expect(events.map((e) => e.kind)).toEqual(["assistant_text", "tool_use"]);
    expect(events[1].payload).toMatchObject({ name: "Read" });
  });

  it("maps result cost and subtype", () => {
    const events = toAgentEvents({
      type: "result",
      subtype: "success",
      total_cost_usd: 0.01,
      structured_output: { summary: "x" },
    });
    expect(events[0]).toMatchObject({
      kind: "result",
      payload: { subtype: "success", costUsd: 0.01 },
    });
  });

  it("maps token usage from modelUsage", () => {
    const events = toAgentEvents({
      type: "result",
      subtype: "success",
      total_cost_usd: 0.02,
      modelUsage: {
        "claude-sonnet": {
          inputTokens: 1000,
          outputTokens: 500,
          cacheReadInputTokens: 200,
          cacheCreationInputTokens: 100,
        },
        "claude-haiku": {
          inputTokens: 50,
          outputTokens: 10,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
        },
      },
    });
    expect(events[0]).toMatchObject({
      payload: {
        usage: {
          inputTokens: 1050,
          outputTokens: 510,
          cacheReadTokens: 200,
          cacheCreationTokens: 100,
          totalTokens: 1860,
        },
      },
    });
  });

  it("falls back to main-loop usage when modelUsage is absent", () => {
    const events = toAgentEvents({
      type: "result",
      subtype: "success",
      total_cost_usd: 0.01,
      usage: {
        input_tokens: 100,
        output_tokens: 40,
        cache_read_input_tokens: 10,
        cache_creation_input_tokens: 5,
      },
    });
    expect(events[0]).toMatchObject({
      payload: {
        usage: {
          inputTokens: 100,
          outputTokens: 40,
          cacheReadTokens: 10,
          cacheCreationTokens: 5,
          totalTokens: 155,
        },
      },
    });
  });

  it("ignores unknown message types", () => {
    expect(toAgentEvents({ type: "stream_event" })).toEqual([]);
  });
});
