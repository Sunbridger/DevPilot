// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PostmortemDoc } from "../../lib/types.ts";
import { PostmortemDetailView } from "./postmortem-detail-view.tsx";
import { call } from "../../lib/bridge.ts";

vi.mock("../../lib/bridge.ts", () => ({
  call: vi.fn(),
  onWorkerEvent: () => () => {},
}));

const callMock = vi.mocked(call);

const doc: PostmortemDoc = {
  id: "pm_1",
  title: "页面标题",
  summary: "列表摘要",
  status: "draft",
  projectId: "p1",
  projectName: "proj",
  issueId: "i1",
  issueTitle: "issue",
  taskId: "t1",
  rootCauseConfidence: "verified",
    kind: "postmortem",
    sourceIds: [],
    pinned: false,
  tags: [],
  createdAt: 1,
  updatedAt: 2,
  contentMd: "# 修复复盘：旧标题\n\n## 问题\n正文内容\n",
};

beforeEach(() => {
  callMock.mockReset();
  callMock.mockImplementation(async (channel: string) => {
    if (channel === "knowledge.get") return doc as never;
    if (channel === "knowledge.update") return { ok: true } as never;
    throw new Error(`unexpected channel ${channel}`);
  });
});

function renderView() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PostmortemDetailView id="pm_1" />
    </QueryClientProvider>,
  );
}

describe("postmortem detail view", () => {
  it("shows the edited fields with the same body it saves", async () => {
    renderView();

    expect(await screen.findByText("正文内容")).toBeTruthy();
    expect(screen.queryByText("旧标题")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "编辑" }));

    expect(
      (screen.getByLabelText("标题") as HTMLTextAreaElement).value,
    ).toBe("页面标题");
    expect(
      (screen.getByLabelText("摘要") as HTMLTextAreaElement).value,
    ).toBe("列表摘要");
    expect(
      (screen.getByLabelText("正文") as HTMLTextAreaElement).value,
    ).toBe("## 问题\n正文内容\n");

    await userEvent.clear(screen.getByLabelText("标题"));
    await userEvent.type(screen.getByLabelText("标题"), "新标题");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(callMock).toHaveBeenCalledWith("knowledge.update", {
      id: "pm_1",
      title: "新标题",
      summary: "列表摘要",
      contentMd: "# 新标题\n\n## 问题\n正文内容\n",
    });
  });

  it("uses the same collapsible sections in read-only mode", async () => {
    renderView();
    await screen.findByText("正文内容");

    expect(screen.getByRole("button", { name: /摘要/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /正文/ }));

    expect(screen.queryByText("正文内容")).toBeNull();
  });

  it("collapses an editor section", async () => {
    renderView();
    await userEvent.click(
      await screen.findByRole("button", { name: "编辑" }),
    );

    const header = screen.getByRole("button", { name: /标题/ });
    expect(header.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(header);
    expect(screen.queryByLabelText("标题")).toBeNull();
  });
});
