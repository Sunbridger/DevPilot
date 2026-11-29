// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { call } from "../../lib/bridge.ts";
import { ManualPostmortemDialog } from "./manual-postmortem-dialog.tsx";

vi.mock("../../lib/bridge.ts", () => ({
  call: vi.fn(),
  onWorkerEvent: () => () => {},
}));

const callMock = vi.mocked(call);

beforeEach(() => {
  callMock.mockReset();
  callMock.mockImplementation(async () => ({ id: "pm_manual_1" }) as never);
});

function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ManualPostmortemDialog
        open
        onOpenChange={() => {}}
        projects={[{ id: "p1", name: "proj" }]}
        defaultProjectId="p1"
      />
    </QueryClientProvider>,
  );
}

describe("manual postmortem dialog", () => {
  it("creates a draft with the entered content", async () => {
    renderDialog();

    await userEvent.type(screen.getByLabelText("标题"), "手动复盘");
    await userEvent.type(screen.getByLabelText(/摘要/), "摘要内容");
    await userEvent.type(screen.getByLabelText(/正文/), "# 正文");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(callMock).toHaveBeenCalledWith("knowledge.create", {
      projectId: "p1",
      title: "手动复盘",
      summary: "摘要内容",
      contentMd: "# 正文",
      status: "draft",
    });
  });
});
