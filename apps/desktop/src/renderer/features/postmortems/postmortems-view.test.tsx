// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PostmortemSummary } from "../../lib/types.ts";
import { PostmortemsView } from "./postmortems-view.tsx";
import { call } from "../../lib/bridge.ts";

vi.mock("../../lib/bridge.ts", () => ({
  call: vi.fn(),
  onWorkerEvent: () => () => {},
}));

const callMock = vi.mocked(call);

function row(overrides: Partial<PostmortemSummary>): PostmortemSummary {
  return {
    id: "pm_1",
    title: "登录后刷新导致 401 循环",
    summary: "JWT 刷新未加锁",
    status: "approved",
    projectId: "p1",
    projectName: "acme-web",
    issueId: "i1",
    issueTitle: "登录失败率突增",
    taskId: "t1",
    rootCauseConfidence: "verified",
    tags: ["src/auth.ts"],
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

const approved = row({});
const draft = row({
  id: "pm_2",
  title: "导出 CSV 内存溢出",
  summary: "流式写入",
  status: "draft",
  projectName: "acme-api",
});

beforeEach(() => {
  callMock.mockReset();
  callMock.mockImplementation(async (channel: string, args?: unknown) => {
    if (channel === "projects.list") {
      return [
        { id: "p1", name: "acme-web" },
        { id: "p2", name: "acme-api" },
      ] as never;
    }
    if (channel === "knowledge.list") {
      const status = (args as { status?: string } | undefined)?.status;
      return [approved, draft].filter(
        (item) => !status || item.status === status,
      ) as never;
    }
    throw new Error(`unexpected channel ${channel}`);
  });
});

function renderView() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PostmortemsView />
    </QueryClientProvider>,
  );
}

describe("postmortems view", () => {
  it("lists postmortems and switches status filter", async () => {
    renderView();

    expect(
      await screen.findByText("登录后刷新导致 401 循环"),
    ).toBeTruthy();
    expect(screen.getByText("导出 CSV 内存溢出")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "草稿" }));

    expect(screen.queryByText("登录后刷新导致 401 循环")).toBeNull();
    expect(screen.getByText("导出 CSV 内存溢出")).toBeTruthy();
  });
});
