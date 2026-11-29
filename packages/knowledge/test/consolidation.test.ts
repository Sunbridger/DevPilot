import { describe, it, expect } from "vitest";
import {
  buildConsolidationPrompt,
  parseConsolidationOutput,
} from "../src/consolidation.ts";

const docs = ["pm_1", "pm_2", "pm_3"].map((id) => ({
  id,
  title: `标题${id}`,
  summary: "摘要",
  tags: ["src/auth.ts"],
  contentMd: "内容",
}));

const topic = {
  title: "登录态",
  summary: "并发刷新与 token 覆盖",
  contentMd: "来源：pm_1、pm_2、pm_3 的正文",
  tags: ["src/auth.ts"],
  sourceIds: ["pm_1", "pm_2", "pm_3"],
};

describe("memory consolidation", () => {
  it("prompt includes the sources and grouping rules", () => {
    const prompt = buildConsolidationPrompt(docs);
    expect(prompt).toContain("至少 3 篇");
    expect(prompt).toContain("pm_1");
  });

  it("accepts a valid topic", () => {
    const result = parseConsolidationOutput(
      { topics: [topic] },
      new Set(["pm_1", "pm_2", "pm_3"]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.topics[0]?.sourceIds).toHaveLength(3);
  });

  it("rejects unknown sources, small groups, and uncited content", () => {
    expect(
      parseConsolidationOutput(
        { topics: [{ ...topic, sourceIds: ["pm_1", "pm_2", "nope"] }] },
        new Set(["pm_1", "pm_2", "pm_3"]),
      ).ok,
    ).toBe(false);
    expect(
      parseConsolidationOutput(
        { topics: [{ ...topic, sourceIds: ["pm_1", "pm_2"] }] },
        new Set(["pm_1", "pm_2", "pm_3"]),
      ).ok,
    ).toBe(false);
    expect(
      parseConsolidationOutput(
        { topics: [{ ...topic, contentMd: "没有来源" }] },
        new Set(["pm_1", "pm_2", "pm_3"]),
      ).ok,
    ).toBe(false);
  });
});
