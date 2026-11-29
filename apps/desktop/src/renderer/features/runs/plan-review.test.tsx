// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FixPlan } from "../../lib/types.ts";
import { PlanDetails, PlanGateNotice } from "./plan-review.tsx";

const plan: FixPlan = {
  summary: "修复 401",
  rootCause: {
    statement: "并发刷新覆盖 token",
    evidence: [{ file: "src/auth.ts", line: 1, why: "无锁" }],
    confidence: "medium",
  },
  files: [{ path: "src/auth.ts", reason: "加锁" }],
  steps: [{ order: 1, description: "加锁" }],
  testPlan: ["npm test"],
  risks: [],
  assumptions: [
    {
      statement: "只有 Web 端调用该接口",
      ifWrong: "移动端会继续报错",
      impact: "high",
    },
  ],
  alternatives: [{ approach: "改调用方", whyNot: "影响面更大" }],
  blocked: { reason: "缺少期望行为", needed: ["产品确认 A/B"] },
};

describe("plan details", () => {
  it("shows assumptions, alternatives and blocked reasons", async () => {
    render(<PlanDetails plan={plan} />);
    await userEvent.click(
      screen.getByRole("button", { name: "查看完整方案" }),
    );

    expect(screen.getByText("假设")).toBeTruthy();
    expect(screen.getByText(/只有 Web 端调用/)).toBeTruthy();
    expect(screen.getByText(/移动端会继续报错/)).toBeTruthy();
    expect(screen.getByText("备选方案")).toBeTruthy();
    expect(screen.getByText(/改调用方/)).toBeTruthy();
    expect(screen.getByText(/缺少期望行为/)).toBeTruthy();
  });

  it("replaces confidence with human confirmation when the plan is gated", () => {
    render(
      <PlanDetails
        plan={{
          ...plan,
          blocked: undefined,
          rootCause: { ...plan.rootCause, confidence: "high" },
        }}
      />,
    );
    expect(screen.getByText("需要人工确认")).toBeTruthy();
    expect(screen.queryByText("高置信度")).toBeNull();
  });

  it("shows confidence only when the plan has no advisory", () => {
    render(
      <PlanDetails
        plan={{
          ...plan,
          blocked: undefined,
          assumptions: undefined,
          rootCause: { ...plan.rootCause, confidence: "high" },
        }}
      />,
    );
    expect(screen.getByText("高置信度")).toBeTruthy();
    expect(screen.queryByText("需要人工确认")).toBeNull();
  });

  it("explains why approval is disabled", () => {
    render(<PlanGateNotice plan={plan} />);
    expect(screen.getByText("无法继续执行")).toBeTruthy();
    expect(screen.getByText(/重新修复/)).toBeTruthy();
  });

  it("keeps the summary visible and expands details from the header", async () => {
    render(<PlanDetails plan={plan} />);
    expect(screen.getByText("修复 401")).toBeTruthy();
    expect(screen.queryByText("拟改文件")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /修复方案/ }));

    expect(screen.getByText("拟改文件")).toBeTruthy();
  });

  it("renders an old plan without the new fields", () => {
    const {
      assumptions: _assumptions,
      alternatives: _alternatives,
      blocked: _blocked,
      ...legacy
    } = plan;
    render(<PlanDetails plan={legacy} />);

    expect(screen.queryByText("假设")).toBeNull();
    expect(screen.queryByText("备选方案")).toBeNull();
    expect(screen.getByText("修复 401")).toBeTruthy();
  });
});
