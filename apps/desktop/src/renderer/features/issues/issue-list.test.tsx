// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { IssueSummary } from "../../lib/types.ts";
import { IssueList } from "./issue-list.tsx";
import { navActions, useRoute } from "../../app/navigation.ts";
import { call } from "../../lib/bridge.ts";

vi.mock("../../lib/bridge.ts", () => ({
  call: vi.fn(),
  onWorkerEvent: () => () => {},
}));

const callMock = vi.mocked(call);

function issue(overrides: Partial<IssueSummary> = {}): IssueSummary {
  return {
    id: "issue-1",
    identifier: "DEV-1",
    number: 1,
    title: "示例问题",
    descriptionMd: "",
    severity: "high",
    source: "sentry",
    sourceStatus: "unresolved",
    status: "open",
    sourceUrl: null,
    stackTrace: null,
    sourceProjectSlug: null,
    releaseVersion: null,
    releaseCommit: null,
    autofixBlocked: null,
    projectId: "project-1",
    projectName: "demo",
    stage: "todo",
    taskId: null,
    taskStatus: null,
    taskStep: null,
    attempt: 0,
    costUsd: 0,
    cancelRequested: false,
    latestTaskId: null,
    latestTaskStatus: null,
    firstSeenAt: 0,
    lastSeenAt: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function RouteProbe() {
  return <span data-testid="route">{JSON.stringify(useRoute())}</span>;
}

function renderList(items: IssueSummary[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <IssueList issues={items} />
      <RouteProbe />
    </QueryClientProvider>,
  );
}

describe("IssueList 行操作菜单", () => {
  beforeEach(() => {
    callMock.mockReset();
    callMock.mockResolvedValue([]);
    navActions.reset({ kind: "issues", filter: {} });
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  it("spins the row status while a sub-state is running", () => {
    const { container } = renderList([
      issue({ latestTaskStatus: "PLANNING" }),
    ]);
    expect(container.querySelector(".status-spin")).toBeTruthy();
  });

  it("点击「编辑问题」打开编辑弹窗，不跳转详情页", async () => {
    const user = userEvent.setup();
    renderList([issue()]);

    await user.click(screen.getByRole("button", { name: "编辑" }));

    expect(screen.getByText("编辑 DEV-1")).toBeTruthy();
    expect(screen.getByTestId("route").textContent).toBe(
      JSON.stringify({ kind: "issues", filter: {} }),
    );
  });

  function project(autoFix: boolean) {
    return { id: "project-1", autoFix };
  }

  it("shows the autofix blocked badge with its reason", async () => {
    callMock.mockImplementation(async (ch: string) =>
      ch === "projects.list" ? [project(true)] : [],
    );
    renderList([issue({ autofixBlocked: "release_missing" })]);

    const badge = await screen.findByText(/未自动修复/);
    expect(badge.textContent).toContain("未取到 release");
    expect(badge.getAttribute("title")).toContain("未取到 release");
  });

  it("hides the badge when the project has autofix off", async () => {
    callMock.mockImplementation(async (ch: string) =>
      ch === "projects.list" ? [project(false)] : [],
    );
    renderList([issue({ autofixBlocked: "release_missing" })]);

    await waitFor(() => expect(callMock).toHaveBeenCalledWith("projects.list"));
    await waitFor(() => expect(screen.queryByText(/未自动修复/)).toBeNull());
  });

  it("hides the badge for issues that were not blocked", async () => {
    callMock.mockImplementation(async (ch: string) =>
      ch === "projects.list" ? [project(true)] : [],
    );
    renderList([issue({ autofixBlocked: null })]);

    await waitFor(() => expect(callMock).toHaveBeenCalledWith("projects.list"));
    expect(screen.queryByText(/未自动修复/)).toBeNull();
  });

  it("点击「删除问题」打开确认框，不跳转详情页", async () => {
    const user = userEvent.setup();
    renderList([issue()]);

    await user.click(screen.getByLabelText("删除 DEV-1"));

    expect(screen.getByText("删除 DEV-1？")).toBeTruthy();
    expect(screen.getByTestId("route").textContent).toBe(
      JSON.stringify({ kind: "issues", filter: {} }),
    );
  });
});
