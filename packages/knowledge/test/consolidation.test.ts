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
  contentMd: "来源：标题pm_1、标题pm_2、标题pm_3",
  tags: ["src/auth.ts"],
  sourceIds: ["pm_1", "pm_2", "pm_3"],
};

describe("memory consolidation", () => {
  it("prompt includes the sources and grouping rules", () => {
    const prompt = buildConsolidationPrompt(docs);
    expect(prompt).toContain("至少 3 篇");
    expect(prompt).toContain("pm_1");
  });

  it("accepts a valid topic and an empty no-op result", () => {
    const result = parseConsolidationOutput({ topics: [topic] }, docs);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.topics[0]?.sourceIds).toHaveLength(3);
    expect(parseConsolidationOutput({ topics: [] }, docs)).toEqual({
      ok: true,
      topics: [],
    });
  });

  it("rejects unknown sources, small groups, and uncited content", () => {
    expect(
      parseConsolidationOutput(
        { topics: [{ ...topic, sourceIds: ["pm_1", "pm_2", "nope"] }] },
        docs,
      ).ok,
    ).toBe(false);
    expect(
      parseConsolidationOutput(
        { topics: [{ ...topic, sourceIds: ["pm_1", "pm_2"] }] },
        docs,
      ).ok,
    ).toBe(false);
    expect(
      parseConsolidationOutput(
        { topics: [{ ...topic, contentMd: "没有来源" }] },
        docs,
      ).ok,
    ).toBe(false);
  });

  it("rejects source ids reused across topics", () => {
    expect(
      parseConsolidationOutput(
        {
          topics: [
            topic,
            { ...topic, title: "另一个", sourceIds: ["pm_1", "pm_4", "pm_5"] },
          ],
        },
        [
          ...docs,
          { id: "pm_4", title: "标题pm_4", summary: "", tags: [], contentMd: "" },
          { id: "pm_5", title: "标题pm_5", summary: "", tags: [], contentMd: "" },
        ],
      ).ok,
    ).toBe(false);
  });
});
