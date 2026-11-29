import { describe, it, expect } from "vitest";
import {
  buildPostmortemPrompt,
  deriveConfidenceFromExits,
  parsePostmortemAnalysis,
  renderPostmortemMd,
  tagsFromDiffStat,
} from "../src/postmortem.ts";
import type {
  PostmortemAnalysis,
  PostmortemFacts,
} from "../src/postmortem.ts";

const facts: PostmortemFacts = {
  taskId: "t1",
  projectId: "p1",
  issueId: "i1",
  generatedAt: 1_760_000_000_000,
  issue: {
    title: "boom",
    descriptionMd: "desc",
    sourceUrl: "https://s/1",
    stackText: "at a.ts:1",
  },
  plans: [
    {
      version: 1,
      status: "rejected",
      requestedAt: 1,
      summaryText: "方案一",
      comment: "太粗暴",
    },
    {
      version: 2,
      status: "approved",
      requestedAt: 2,
      summaryText: "方案二",
      comment: null,
    },
  ],
  finalPlan: {
    summary: "最终方案",
    rootCause: { statement: "空指针" },
    steps: [{ order: 1, description: "加守卫" }],
  },
  patch: {
    patch: "diff --git a/src/a.ts b/src/a.ts\n+fix",
    stat: " src/a.ts | 2 +-",
  },
  baseline: { attempt: 1, exitCode: 1, output: "baseline fail", durationMs: 10 },
  verify: { attempt: 1, exitCode: 0, output: "ok", durationMs: 12 },
  failedAttempts: [
    { attempt: 1, exitCode: 1, output: "verify fail", durationMs: 11 },
  ],
  attempts: 1,
};

const analysis: PostmortemAnalysis = {
  title: "空指针修复",
  summary: "加空守卫",
  rootCause: "user 可能为空",
  finalSolution: "在入口加守卫",
  lessons: ["先查调用方"],
  wrongApproaches: [
    { version: 1, approach: "全局 try/catch", whyRejected: "掩盖问题" },
  ],
  codeChanges: [{ path: "src/a.ts", change: "加守卫", reason: "防空" }],
  verification: "基线失败、修改后通过",
};

describe("postmortem rendering", () => {
  it("keeps facts verbatim and writes the narrative sections", () => {
    const md = renderPostmortemMd(facts, analysis);
    expect(md.startsWith("# 修复复盘：空指针修复")).toBe(true);
    expect(md).toContain("## 问题");
    expect(md).toContain("方案一");
    expect(md).toContain("太粗暴");
    expect(md).toContain("verify fail");
    expect(md).toContain("src/a.ts | 2 +-");
    expect(md).toContain("在入口加守卫");
    expect(md).toContain("先查调用方");
  });

  it("omits optional analysis sections when absent", () => {
    const md = renderPostmortemMd(facts, {
      ...analysis,
      wrongApproaches: undefined,
      codeChanges: undefined,
      verification: undefined,
    });
    expect(md).not.toContain("### 方案分析");
    expect(md).not.toContain("### 改动说明");
  });

  it("rejects missing required fields and filters unknown paths/versions", () => {
    expect(parsePostmortemAnalysis({ title: "x" }, facts).ok).toBe(false);
    const result = parsePostmortemAnalysis(
      {
        ...analysis,
        wrongApproaches: [
          { version: 1, approach: "a", whyRejected: "b" },
          { version: 2, approach: "approved-plan", whyRejected: "b" },
          { version: 9, approach: "fake", whyRejected: "b" },
        ],
        codeChanges: [
          { path: "src/a.ts", change: "c", reason: "r" },
          { path: "src/evil.ts", change: "c", reason: "r" },
        ],
      },
      facts,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.wrongApproaches).toHaveLength(1);
    expect(result.value.codeChanges?.map((item) => item.path)).toEqual([
      "src/a.ts",
    ]);
  });

  it("truncates the patch and tags files from the stat", () => {
    const long: PostmortemFacts = {
      ...facts,
      patch: {
        patch: "x".repeat(50_000),
        stat: " src/a.ts | 1 +\n src/b.ts | 2 +-\n 2 files changed",
      },
    };
    expect(renderPostmortemMd(long, analysis)).toContain("patch 已截断");
    expect(tagsFromDiffStat(long.patch!.stat)).toEqual([
      "src/a.ts",
      "src/b.ts",
    ]);
  });

  it("compacts long titles and summaries into one bounded line", () => {
    const result = parsePostmortemAnalysis(
      {
        ...analysis,
        title: `标${"题".repeat(100)}`,
        summary: `摘\n要 ${"内".repeat(300)}`,
      },
      facts,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.title.length).toBeLessThanOrEqual(60);
    expect(result.value.title.endsWith("…")).toBe(true);
    expect(result.value.summary.length).toBeLessThanOrEqual(120);
    expect(result.value.summary).not.toContain("\n");
  });

  it("prompt carries the rejection history and the no-invention rule", () => {
    const prompt = buildPostmortemPrompt(facts);
    expect(prompt).toContain("方案一");
    expect(prompt).toContain("太粗暴");
    expect(prompt).toContain("不得编造");
  });

  it("warns that the workspace may be stale when the worktree was recycled", () => {
    const stale = buildPostmortemPrompt(facts, { worktreeMissing: true });
    expect(stale).toContain("可能已不含本次改动");
    expect(buildPostmortemPrompt(facts)).not.toContain("可能已不含本次改动");
  });

  it("marks root cause verified only when baseline failed and after passed", () => {
    expect(deriveConfidenceFromExits(1, 0)).toBe("verified");
    expect(deriveConfidenceFromExits(0, 0)).toBe("suspected");
    expect(deriveConfidenceFromExits(null, 0)).toBe("suspected");
  });
});
