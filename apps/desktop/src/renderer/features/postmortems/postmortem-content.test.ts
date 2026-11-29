import { describe, expect, it } from "vitest";
import { bodyOfContent, withTitleHeading } from "./postmortem-content.ts";

describe("postmortem content", () => {
  it("strips the generated heading so the page title is the only title", () => {
    expect(bodyOfContent("# 修复复盘：旧标题\n\n## 问题\n内容\n")).toBe(
      "## 问题\n内容\n",
    );
    expect(bodyOfContent("## 问题\n内容\n")).toBe("## 问题\n内容\n");
  });

  it("rewrites the heading from the edited title", () => {
    expect(withTitleHeading("新标题", "## 问题\n内容\n")).toBe(
      "# 新标题\n\n## 问题\n内容\n",
    );
    expect(withTitleHeading("新标题", "# 旧标题\n\n## 问题\n")).toBe(
      "# 新标题\n\n## 问题\n",
    );
  });
});
