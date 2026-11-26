export type ReproStrategy = "existing_test" | "new_test" | "manual_steps" | "none";
export type TestOutcome = "fail" | "pass" | "unknown";

/**
 * 只有「修改前同一测试失败、修改后通过」才算根因被验证。
 * 全量测试全绿只能说明没有回归，不能证明根因判断正确。
 */
export function deriveRootCauseConfidence(input: {
  repro: ReproStrategy;
  baseline: TestOutcome;
  after: TestOutcome;
}): "verified" | "suspected" {
  const isTest = input.repro === "existing_test" || input.repro === "new_test";
  return isTest && input.baseline === "fail" && input.after === "pass"
    ? "verified"
    : "suspected";
}

export interface PostmortemInput {
  issue: { title: string; descriptionMd?: string; sourceUrl?: string };
  plan: {
    summary: string;
    rootCause: { statement: string; confidence: string };
    steps?: Array<{ order: number; description: string }>;
  } | null;
  patch: { patch: string; stat: string } | null;
  verify: {
    verdict: string;
    baseline: { exitCode: number; failing: string[] };
    after: { exitCode: number; failing: string[] };
  } | null;
  attempts: number;
}

export function buildPostmortem(input: PostmortemInput): string {
  const lines: string[] = [];
  const push = (line = "") => lines.push(line);

  push(`# 故障复盘：${input.issue.title}`);
  push();
  push("## 问题描述");
  push(input.issue.descriptionMd?.trim() || "（无描述）");
  push();
  push("## 故障现象");
  push(`由 Issue 触发，共执行 ${input.attempts} 轮修复尝试。`);
  push();
  push("## 根因分析");
  if (input.plan) {
    push(`${input.plan.rootCause.statement}（模型置信度：${input.plan.rootCause.confidence}）`);
  } else {
    push("（未生成计划，根因未知）");
  }
  push();
  push("## 代码定位");
  if (input.plan?.steps?.length) {
    for (const step of input.plan.steps) push(`- ${step.description}`);
  } else {
    push("（无）");
  }
  push();
  push("## 修复方案");
  push(input.plan?.summary ?? "（无）");
  push();
  push("## 修改文件");
  push(input.patch?.stat?.trim() || "（无改动）");
  push();
  push("## 验证结果");
  if (input.verify) {
    push(`verdict: ${input.verify.verdict}`);
    push(`- 修改前：exit ${input.verify.baseline.exitCode}，失败用例 ${input.verify.baseline.failing.length} 个`);
    push(`- 修改后：exit ${input.verify.after.exitCode}，失败用例 ${input.verify.after.failing.length} 个`);
  } else {
    push("没有可用的验证结果");
  }
  push();
  push("## 可复用经验");
  push(input.plan ? "（待人工补充）" : "（待人工补充）");
  push();
  push("## 关联 Issue");
  push(input.issue.sourceUrl ?? "（无链接）");
  push();
  push("## Git Commit");
  push("（未提交；改动留在 worktree 等待人工审查）");

  return lines.join("\n") + "\n";
}
