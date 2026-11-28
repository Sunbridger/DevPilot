import { describe, expect, it } from "vitest";
import { formatStackForPrompt } from "../src/issue.ts";

describe("formatStackForPrompt", () => {
  it("renders structured stacks with the root cause first", () => {
    const text = formatStackForPrompt(
      JSON.stringify({
        exceptions: [
          {
            type: "Error",
            value: "root cause",
            mechanism: null,
            frames: [
              {
                filename: "../../src/App.tsx",
                function: "CrashBomb",
                lineNo: 107,
                colNo: 13,
                inApp: true,
              },
            ],
          },
        ],
        tags: { environment: "github-pages", release: "881f7193" },
        breadcrumbs: [{ category: "ui.click", message: "button", level: null, timestamp: null }],
        request: null,
      }),
    );

    expect(text).toContain("Error: root cause");
    expect(text).toContain("* ../../src/App.tsx:107:13  CrashBomb");
    expect(text).toContain("environment=github-pages");
    expect(text).toContain("breadcrumbs:");
  });

  it("includes source context under frames", () => {
    const text = formatStackForPrompt(
      JSON.stringify({
        exceptions: [
          {
            type: "Error",
            value: "boom",
            mechanism: null,
            frames: [
              {
                filename: "src/a.ts",
                function: "boom",
                lineNo: 2,
                inApp: true,
                context: [
                  { line: 1, code: "if (!ok) {" },
                  { line: 2, code: "throw new Error()" },
                ],
              },
            ],
          },
        ],
        tags: {},
        breadcrumbs: [],
        request: null,
      }),
    );

    expect(text).toContain("* src/a.ts:2  boom");
    expect(text).toContain(">    2 | throw new Error()");
    expect(text).toContain("     1 | if (!ok) {");
  });

  it("still renders legacy frame arrays", () => {
    const text = formatStackForPrompt(
      JSON.stringify([
        { filename: "src/a.ts", function: "boom", lineNo: 3 },
      ]),
    );
    expect(text).toContain("src/a.ts:3");
    expect(text).toContain("boom");
  });

  it("returns raw text when the payload is not JSON", () => {
    expect(formatStackForPrompt("TypeError: boom")).toBe("TypeError: boom");
    expect(formatStackForPrompt(null)).toBe("");
  });
});
