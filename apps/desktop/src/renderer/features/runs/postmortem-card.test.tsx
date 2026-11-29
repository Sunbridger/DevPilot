// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PostmortemForTask } from "../../lib/types.ts";
import { PostmortemCard } from "./postmortem-card.tsx";
import { call } from "../../lib/bridge.ts";

vi.mock("../../lib/bridge.ts", () => ({
  call: vi.fn(),
  onWorkerEvent: () => () => {},
}));

const callMock = vi.mocked(call);

function renderCard(value: PostmortemForTask) {
  callMock.mockImplementation(async (channel: string) => {
    if (channel === "knowledge.forTask") return value as never;
    if (channel === "knowledge.generate") return { queued: true } as never;
    throw new Error(`unexpected channel ${channel}`);
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PostmortemCard taskId="t1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  callMock.mockReset();
});

describe("postmortem card", () => {
  it("disables the button while a job is pending", async () => {
    renderCard({
      doc: null,
      job: { state: "pending", attempts: 1, error: null },
    });

    const button = await screen.findByRole("button", { name: "生成中" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows retry after a failed job", async () => {
    renderCard({
      doc: null,
      job: { state: "failed", attempts: 1, error: "CLI 超时" },
    });

    expect(await screen.findByText("CLI 超时")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重新生成" })).toBeTruthy();
  });

  it("links to the existing document", async () => {
    renderCard({
      doc: {
        id: "pm_t1",
        title: "空指针修复",
        summary: "加空守卫",
        status: "draft",
        projectId: "p1",
        projectName: "proj",
        issueId: "i1",
        issueTitle: "boom",
        taskId: "t1",
        rootCauseConfidence: "verified",
    kind: "postmortem",
    sourceIds: [],
    pinned: false,
        tags: ["src/a.ts"],
        createdAt: 1,
        updatedAt: 2,
        contentMd: "# 复盘",
      },
      job: null,
    });

    expect(
      await screen.findByRole("button", { name: "查看复盘" }),
    ).toBeTruthy();
  });
});
