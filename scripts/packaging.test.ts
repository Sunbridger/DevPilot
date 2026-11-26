import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const config = readFileSync("electron-builder.yml", "utf8");

describe("packaging config", () => {
  it("unpacks the agent sdk and its platform binary", () => {
    expect(config).toContain("asarUnpack");
    expect(config).toContain("@anthropic-ai/claude-agent-sdk");
    expect(config).toContain("@anthropic-ai/claude-agent-sdk-darwin-arm64");
  });

  it("targets only mac arm64 for the MVP", () => {
    expect(config).toMatch(/target:\s*dmg/);
    expect(config).toContain("arm64");
  });

  it("keeps the worker entry outside asar", () => {
    expect(config).toContain("apps/worker/dist");
  });
});
