import type { FixPlan } from "./types.ts";

export interface PlanGate {
  disabled: boolean;
  reason: string | null;
  guidance: string;
}

/** 人工批准按钮的门控：blocked / 低置信度 / 高影响假设。 */
export function planGate(plan: FixPlan | null): PlanGate {
  if (!plan) return { disabled: false, reason: null, guidance: "" };

  if (plan.blocked) {
    return {
      disabled: true,
      reason: `方案缺少继续规划的信息：${plan.blocked.reason}`,
      guidance: "补充 issue 描述或复现信息后，点「重新修复」重新规划。",
    };
  }

  if (plan.rootCause?.confidence === "low") {
    return {
      disabled: true,
      reason: "根因置信度为低，不能直接执行。",
      guidance:
        "在下方「方案讨论」里补充复现步骤、期望行为或已知约束，发送后会重新规划。",
    };
  }

  const assumption = plan.assumptions?.find((item) => item.impact === "high");
  if (assumption) {
    return {
      disabled: true,
      reason: `方案包含高影响假设：${assumption.statement}`,
      guidance:
        "在下方「方案讨论」里确认或否定这个假设，发送后会重新规划；确认成立时可以要求按当前方案执行。",
    };
  }

  return { disabled: false, reason: null, guidance: "" };
}
