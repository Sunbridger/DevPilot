// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TaskEvent } from "../../lib/types.ts";
import { PromptLogs } from "./prompt-logs.tsx";

const event: TaskEvent = {
  id: 1,
  taskId: "t1",
  ts: 1,
  kind: "prompt",
  level: "info",
  payload: JSON.stringify({
    phase: "plan",
    cwd: "/tmp/wt",
    prompt: "问题：boom\n请输入方案",
  }),
};

describe("prompt logs", () => {
  it("collapses each prompt and expands it on click", async () => {
    render(<PromptLogs events={[event]} />);

    expect(screen.getByText("模型提示词")).toBeTruthy();
    expect(screen.getByText("规划提示词")).toBeTruthy();
    expect(screen.queryByText(/问题：boom/)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /规划提示词/ }));
    expect(screen.getByText(/问题：boom/)).toBeTruthy();
  });

  it("collapses the whole module from its header", async () => {
    render(<PromptLogs events={[event]} />);
    await userEvent.click(screen.getByRole("button", { name: /模型提示词/ }));
    expect(screen.queryByText("规划提示词")).toBeNull();
  });

  it("renders nothing when there is no prompt event", () => {
    const { container } = render(<PromptLogs events={[]} />);
    expect(container.textContent).toBe("");
  });
});
