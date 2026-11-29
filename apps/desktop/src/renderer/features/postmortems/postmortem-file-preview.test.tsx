// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PostmortemFilePreview } from "./postmortem-file-preview.tsx";
import { call } from "../../lib/bridge.ts";

vi.mock("../../lib/bridge.ts", () => ({
  call: vi.fn(),
  onWorkerEvent: () => () => {},
}));

const callMock = vi.mocked(call);

beforeEach(() => {
  callMock.mockReset();
  callMock.mockImplementation(async (channel: string) => {
    if (channel === "app.info") {
      return {
        version: "0.1.0",
        electron: "33",
        dbPath: "/tmp/userdata/devpilot.db",
        worktreeRoot: "/tmp/userdata/worktrees",
        sdkVersion: "0.3.332",
      } as never;
    }
    throw new Error(`unexpected channel ${channel}`);
  });
});

function renderPreview(status: "draft" | "approved" | "archived") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PostmortemFilePreview
        docId="pm_1"
        projectId="p1"
        status={status}
        title="登录 401"
        summary="刷新未加锁"
        tags={["src/auth.ts"]}
        contentMd="# 登录 401\n\n正文"
      />
    </QueryClientProvider>,
  );
}

describe("postmortem file preview", () => {
  it("shows the projected path, index line, file content and load timing", async () => {
    renderPreview("draft");

    expect(
      await screen.findByText(/memory\/p1\/postmortems\/pm_1\.md/),
    ).toBeTruthy();
    expect(screen.getAllByText(/登录 401/).length).toBeGreaterThan(0);
    expect(screen.getByText(/src\/auth\.ts/)).toBeTruthy();
    expect(screen.getByText("注入到 Plan 的提示词")).toBeTruthy();
    expect(screen.getByText(/草稿不会/)).toBeTruthy();
    expect(screen.getByText(/# 登录 401/)).toBeTruthy();
  });

  it("tells approved documents when they will be indexed", () => {
    renderPreview("approved");
    expect(screen.getByText(/下一次规划时会参考/)).toBeTruthy();
  });

  it("marks archived documents as no longer loaded", () => {
    renderPreview("archived");
    expect(screen.getByText(/不再加载/)).toBeTruthy();
  });
});
