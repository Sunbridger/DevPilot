import { describe, it, expect } from "vitest";
import {
  buildPostmortem,
  deriveRootCauseConfidence,
} from "../src/postmortem.ts";

describe("root cause confidence", () => {
  it("is verified only when a repro failed before and the same test passes after", () => {
    expect(
      deriveRootCauseConfidence({
        repro: "new_test",
        baseline: "fail",
        after: "pass",
      }),
    ).toBe("verified");
    expect(
      deriveRootCauseConfidence({
        repro: "existing_test",
        baseline: "fail",
        after: "pass",
      }),
    ).toBe("verified");
  });

  it("stays suspected when the repro or the before/after pair is missing", () => {
    expect(
      deriveRootCauseConfidence({
        repro: "none",
        baseline: "pass",
        after: "pass",
      }),
    ).toBe("suspected");
    expect(
      deriveRootCauseConfidence({
        repro: "existing_test",
        baseline: "pass",
        after: "pass",
      }),
    ).toBe("suspected");
    expect(
      deriveRootCauseConfidence({
        repro: "manual_steps",
        baseline: "fail",
        after: "pass",
      }),
    ).toBe("suspected");
  });
});

describe("postmortem document", () => {
  it("contains the real diff stat and the verification verdict", () => {
    const md = buildPostmortem({
      issue: { title: "boom", sourceUrl: "https://sentry/1" },
      plan: {
        summary: "add null guard",
        rootCause: { statement: "user may be null", confidence: "high" },
      },
      patch: { patch: "diff --git a/src/a.txt b/src/a.txt", stat: "src/a.txt | 1 +" },
      verify: {
        verdict: "pass",
        baseline: { exitCode: 1, failing: ["a"] },
        after: { exitCode: 0, failing: [] },
      },
      attempts: 1,
    });

    expect(md).toContain("## 修改文件");
    expect(md).toContain("src/a.txt");
    expect(md).toContain("verdict: pass");
    expect(md).toContain("## 关联 Issue");
  });

  it("states that nothing was verified when there is no diff", () => {
    const md = buildPostmortem({
      issue: { title: "boom" },
      plan: null,
      patch: null,
      verify: null,
      attempts: 0,
    });
    expect(md).toContain("没有可用的验证结果");
  });
});
