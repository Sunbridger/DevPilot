// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Project } from "../../lib/types.ts";
import { ProjectPanel } from "./projects-view.tsx";

// jsdom 没有 PointerEvent；Base UI 的 Switch 在点击时会构造它
if (!(window as unknown as { PointerEvent?: unknown }).PointerEvent) {
  (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent;
}

const mocks = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../../lib/bridge.ts", () => ({
  call: mocks.call,
  onWorkerEvent: () => () => {},
}));

function project(): Project {
  return {
    id: "p1",
    name: "demo",
    path: "/tmp/demo",
    defaultBranch: "main",
    enabled: true,
    commands: "{}",
    allowBash: true,
    allowNetwork: true,
    useWorktree: false,
    autoFix: false,
    autoFixRequireApproval: true,
    autoFixMinConfidence: "medium",
    autoFixMinSeverity: "high",
    autoFixMaxQueued: 1,
    autoFixDailyBudgetCny: 20,
    autoFixEnabledAt: null,
    autoSummary: false,
    autoFixQueued: 0,
    autoFixSpentTodayCny: 0,
    dataSource: null,
    demo: false,
  };
}

function renderPanel(overrides: Partial<Project> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectPanel
        project={{ ...project(), ...overrides }}
        creating={false}
        onToggle={() => {}}
        onSaved={() => {}}
        onCancelCreate={() => {}}
        onDelete={() => {}}
        onRemoveDemo={() => {}}
      />
    </QueryClientProvider>,
  );
}

function isDisabled(el: HTMLElement): boolean {
  return (
    el.hasAttribute("disabled") ||
    el.getAttribute("aria-disabled") === "true" ||
    (el as HTMLButtonElement).disabled === true
  );
}

describe("ProjectPanel autofix section", () => {
  beforeEach(() => {
    mocks.call.mockReset();
    mocks.call.mockResolvedValue(null);
  });

  function toggle(index: number) {
    fireEvent.click(switchAt(index));
  }

  function switchAt(index: number) {
    return document.querySelectorAll<HTMLElement>('[role="switch"]')[index]!;
  }

  function autofixSwitch(): HTMLElement {
    const section = screen.getByText("自动修复与复盘").closest("section")!;
    return section.querySelector<HTMLElement>('[role="switch"]')!;
  }

  it("hides the autofix options until autofix is enabled", () => {
    renderPanel();
    expect(screen.queryByText("执行前需要人工审批")).toBeNull();
    expect(screen.queryByLabelText(/每日预算/)).toBeNull();

    fireEvent.click(autofixSwitch());

    expect(screen.getByText("执行前需要人工审批")).toBeTruthy();
    expect(screen.getByLabelText(/每日预算/)).toBeTruthy();
  });

  it("locks worktree mode once autofix is enabled", () => {
    renderPanel();
    const worktree = screen
      .getByText("启用 Worktree")
      .closest("div.flex.items-center")!
      .querySelector<HTMLElement>('[role="switch"]')!;
    expect(isDisabled(worktree)).toBe(false);

    fireEvent.click(autofixSwitch());

    expect(screen.getByText(/自动修复强制使用独立 worktree/)).toBeTruthy();
    expect(isDisabled(worktree)).toBe(true);
  });

  it("reveals the confidence threshold only when approval is off", async () => {
    renderPanel({ autoFix: true });
    expect(screen.queryByLabelText(/最低置信度/)).toBeNull();

    const row = screen
      .getByText("执行前需要人工审批")
      .closest("div.flex.items-center")!;
    fireEvent.click(row.querySelector<HTMLElement>('[role="switch"]')!);

    expect(await screen.findByLabelText(/最低置信度/)).toBeTruthy();
  });

  it("disables save until something changes", () => {
    renderPanel({ autoFix: true });
    expect(isDisabled(screen.getByRole("button", { name: "保存更改" }))).toBe(true);

    fireEvent.change(screen.getByLabelText(/每日预算/), {
      target: { value: "50" },
    });
    expect(screen.getByText("未保存")).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: "保存更改" }))).toBe(false);
  });

  it("clears dirty after saving normalized input", async () => {
    renderPanel();
    const name = screen.getByLabelText("名称");
    fireEvent.change(name, { target: { value: "demo " } });
    expect(screen.getByText("未保存")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));

    await waitFor(() => {
      expect(screen.getByText("已保存")).toBeTruthy();
    });
    expect(isDisabled(screen.getByRole("button", { name: "保存更改" }))).toBe(
      true,
    );
  });

  it("saves the CNY budget with the project", async () => {
    renderPanel({ autoFix: true });
    const budget = screen.getByLabelText(/每日预算/);
    fireEvent.change(budget, { target: { value: "50" } });

    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));

    await waitFor(() => {
      expect(mocks.call).toHaveBeenCalledWith(
        "projects.update",
        expect.objectContaining({ autoFixDailyBudgetCny: 50, autoFix: true }),
      );
    });
  });
});
