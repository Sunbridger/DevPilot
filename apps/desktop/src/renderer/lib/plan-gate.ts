import type { FixPlan } from "./types.ts";

export interface PlanGate {
  /** 阻断批准：只有 blocked 这种无法执行的方案 */
  disabled: boolean;
  /** true 表示自动批准被拦截，但人工仍可直接批准 */
  advisory: boolean;
  reason: string | null;
  guidance: string;
}

/** 人工批准按钮的门控：blocked 阻断；低置信度 / 高影响假设只提示。 */
export function planGate(plan: FixPlan | null): PlanGate {
  if (!plan) {
    return { disabled: false, advisory: false, reason: null, guidance: "" };
  }

  if (plan.blocked) {
    return {
      disabled: true,
      advisory: false,
      reason: `方案缺少继续规划的信息：${plan.blocked.reason}`,
      guidance: "补充 issue 描述或复现信息后，点「重新修复」重新规划。",
    };
  }

  if (plan.rootCause?.confidence === "low") {
    return {
      disabled: false,
      advisory: true,
      reason: "根因置信度为低，自动批准已暂停。",
      guidance:
        "可以人工直接批准，或在下方的「方案讨论」补充复现步骤、期望行为后发送，重新规划。",
    };
  }

  const assumption = plan.assumptions?.find((item) => item.impact === "high");
  if (assumption) {
    return {
      disabled: false,
      advisory: true,
      reason: `方案包含高影响假设：${assumption.statement}`,
      guidance:
        "可以人工直接批准，或在「方案讨论」里确认/否定这个假设后重新规划。",
    };
  }

  return { disabled: false, advisory: false, reason: null, guidance: "" };
}
