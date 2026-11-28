import { describe, expect, it } from "vitest";
import { framesFromEvent, stackFromEvent } from "../src/sentry.ts";

const EVENT = {
  entries: [
    {
      type: "exception",
      data: {
        values: [
          {
            type: "React ErrorBoundary Error",
            value: "boundary",
            mechanism: { type: "chained" },
            stacktrace: {
              frames: [
                {
                  filename: "../../src/App.tsx",
                  function: "App",
                  lineNo: 118,
                  colNo: 27,
                  inApp: true,
                },
              ],
            },
          },
          {
            type: "Error",
            value: "root cause",
            mechanism: { type: "auto.function.react.error_boundary" },
            stacktrace: {
              frames: [
                {
                  filename: "../../node_modules/react-dom/client.js",
                  function: "renderWithHooks",
                  lineNo: 4645,
                  inApp: false,
                },
                {
                  filename: "../../src/App.tsx",
                  function: "CrashBomb",
                  lineNo: 107,
                  colNo: 13,
                  inApp: true,
                },
              ],
            },
          },
        ],
      },
    },
    {
      type: "breadcrumbs",
      data: {
        values: [
          { category: "ui.click", message: "button.demo-card" },
          { timestamp: "2026-11-27T13:00:00Z", category: "console", message: "boom" },
        ],
      },
    },
    {
      type: "request",
      data: { url: "https://example.test/", method: "GET" },
    },
  ],
  tags: [
    { key: "environment", value: "github-pages" },
    { key: "release", value: "881f7193" },
    { key: "url", value: "https://sunbridger.github.io/sentry-react-test/" },
  ],
};

describe("stackFromEvent", () => {
  it("puts the root cause first and keeps every chained exception", () => {
    const stack = stackFromEvent(EVENT);
    expect(stack.exceptions).toHaveLength(2);
    expect(stack.exceptions[0]?.type).toBe("Error");
    expect(stack.exceptions[0]?.value).toBe("root cause");
    expect(stack.exceptions[1]?.type).toBe("React ErrorBoundary Error");
    expect(stack.exceptions[0]?.frames.at(-1)).toMatchObject({
      filename: "../../src/App.tsx",
      function: "CrashBomb",
      lineNo: 107,
      colNo: 13,
      inApp: true,
    });
  });

  it("carries tags, breadcrumbs and request", () => {
    const stack = stackFromEvent(EVENT);
    expect(stack.tags.environment).toBe("github-pages");
    expect(stack.breadcrumbs).toHaveLength(2);
    expect(stack.breadcrumbs[1]?.message).toBe("boom");
    expect(stack.request).toEqual({
      url: "https://example.test/",
      method: "GET",
    });
  });

  it("framesFromEvent returns the root exception frames", () => {
    const frames = framesFromEvent(EVENT);
    expect(frames[0]?.function).toBe("renderWithHooks");
    expect(frames[1]?.function).toBe("CrashBomb");
  });

  it("keeps source context from Sentry frames", () => {
    const stack = stackFromEvent({
      entries: [
        {
          type: "exception",
          data: {
            values: [
              {
                type: "ApiError",
                value: "HTTP 500",
                stacktrace: {
                  frames: [
                    {
                      filename: "../src/errors.ts",
                      function: "triggerFetch500",
                      lineNo: 59,
                      inApp: true,
                      contextLine: "const error = new Error(`HTTP ${response.status}`)",
                      context: [
                        [58, "if (!response.ok) {"],
                        [59, "  const error = new Error(`HTTP ${response.status}`)"],
                        [60, "  error.name = 'ApiError'"],
                      ],
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    });

    const frame = stack.exceptions[0]!.frames[0]!;
    expect(frame.contextLine).toContain("new Error");
    expect(frame.context).toHaveLength(3);
    expect(frame.context?.[1]).toEqual({
      line: 59,
      code: "  const error = new Error(`HTTP ${response.status}`)",
    });
    expect(frame.contextChecked).toBe(true);
  });
});
