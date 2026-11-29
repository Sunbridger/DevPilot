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
    sourceIds: [],
    pinned: false,
    tags: ["src/auth.ts"],
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
    kind: overrides.kind ?? "postmortem",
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
    if (channel === "knowledge.setStatus") return { ok: true } as never;
    if (channel === "knowledge.delete") return { ok: true } as never;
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
    expect(
      screen.getByRole("columnheader", { name: "操作" }),
    ).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "草稿" }));

    expect(screen.queryByText("登录后刷新导致 401 循环")).toBeNull();
    expect(screen.getByText("导出 CSV 内存溢出")).toBeTruthy();
  });

  it("marks topic memories and their source count", async () => {
    callMock.mockImplementation(async (channel: string) => {
      if (channel === "projects.list") return [{ id: "p1", name: "acme" }] as never;
      if (channel === "knowledge.list") {
        return [
          row({
            id: "topic_1",
            title: "登录态主题",
            kind: "topic",
            sourceIds: ["pm_1", "pm_2"],
          }),
        ] as never;
      }
      return { ok: true } as never;
    });
    renderView();

    expect(await screen.findByText("登录态主题")).toBeTruthy();
    expect(screen.getByText("主题")).toBeTruthy();
    expect(screen.getByText(/来源 2 篇/)).toBeTruthy();
  });

  it("toggles status from the list without opening the document", async () => {
    renderView();
    await screen.findByText("导出 CSV 内存溢出");

    await userEvent.click(screen.getByRole("button", { name: "启用" }));

    expect(callMock).toHaveBeenCalledWith("knowledge.setStatus", {
      id: "pm_2",
      status: "approved",
    });
  });

  it("deletes from the list after confirmation", async () => {
    renderView();
    await screen.findByText("登录后刷新导致 401 循环");

    await userEvent.click(
      screen.getAllByRole("button", { name: "删除复盘" })[0]!,
    );
    await userEvent.click(screen.getByRole("button", { name: "删除" }));

    expect(callMock).toHaveBeenCalledWith("knowledge.delete", {
      id: "pm_1",
    });
  });
});
