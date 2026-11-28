import { describe, it, expect } from "vitest";
import {
  AUTOFIX_BLOCK_REASON_LABEL,
  TRIGGER_LABEL,
  autofixBlockLabel,
} from "./labels.ts";

describe("autofix block labels", () => {
  it("maps the known blocking reasons", () => {
    expect(AUTOFIX_BLOCK_REASON_LABEL.release_missing).toBe("未取到 release");
    expect(AUTOFIX_BLOCK_REASON_LABEL.release_forbidden).toBe(
      "无权限读取 release",
    );
    expect(AUTOFIX_BLOCK_REASON_LABEL.commit_missing).toBe(
      "本地缺少该 commit",
    );
  });

  it("falls back to the raw reason for unknown values", () => {
    expect(autofixBlockLabel("something_new")).toBe("something_new");
    expect(autofixBlockLabel(null)).toBeNull();
  });

  it("labels how a task was triggered", () => {
    expect(TRIGGER_LABEL.manual).toBe("手动");
    expect(TRIGGER_LABEL.auto).toBe("自动");
  });
});
