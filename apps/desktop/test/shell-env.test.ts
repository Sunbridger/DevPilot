import { describe, it, expect } from "vitest";
import { parseEnvOutput } from "../src/main/shell-env.ts";

describe("login shell env", () => {
  it("parses NUL-separated env output", () => {
    const env = parseEnvOutput("PATH=/usr/bin:/bin\0HOME=/Users/x\0\0");
    expect(env.PATH).toBe("/usr/bin:/bin");
    expect(env.HOME).toBe("/Users/x");
  });

  it("ignores malformed entries", () => {
    expect(parseEnvOutput("NOEQUALS\0A=1\0")).toEqual({ A: "1" });
  });
});
