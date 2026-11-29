/** 上一版方案只带紧凑摘要，避免把完整 plan JSON 塞进 prompt。 */
const PREVIOUS_PLAN_MAX_CHARS = 3_000;

/** 把上一版方案压成可读文本：让 Agent 知道被驳回的是什么，而不是只看到评论。 */
export function compactPlan(payload: string): string {
  try {
    const plan = JSON.parse(payload) as Record<string, any>;
    const rootCause = (plan.rootCause ?? {}) as Record<string, any>;
    const evidence = Array.isArray(rootCause.evidence)
      ? rootCause.evidence
          .map((item: any) => `- ${item.file}:${item.line} ${item.why}`)
          .join("\n")
      : "";
    const files = Array.isArray(plan.files)
      ? plan.files.map((item: any) => `- ${item.path}: ${item.reason}`).join("\n")
      : "";
    const steps = Array.isArray(plan.steps)
      ? plan.steps
          .map((item: any) => `${item.order}. ${item.description}`)
          .join("\n")
      : "";
    const testPlan = Array.isArray(plan.testPlan) ? plan.testPlan.join("；") : "";
    const risks = Array.isArray(plan.risks) ? plan.risks.join("；") : "";

    const text = [
      `摘要：${String(plan.summary ?? "")}`,
      `根因：${String(rootCause.statement ?? "")}`,
      evidence ? `证据：\n${evidence}` : "",
      files ? `拟改文件：\n${files}` : "",
      steps ? `步骤：\n${steps}` : "",
      testPlan ? `测试计划：${testPlan}` : "",
      risks ? `风险：${risks}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    return text.length > PREVIOUS_PLAN_MAX_CHARS
      ? `${text.slice(0, PREVIOUS_PLAN_MAX_CHARS)}…`
      : text;
  } catch {
    return "";
  }
}
