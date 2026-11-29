// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TaskEvent } from "../../lib/types.ts";
import {
  MemoryRefsCard,
  memoryRefsFromEvents,
} from "./memory-refs.tsx";

function event(payload: unknown, id = 1): TaskEvent {
  return {
    id,
    taskId: "t1",
    ts: id,
    kind: "memory_refs",
    level: "info",
    payload: JSON.stringify(payload),
  };
}

const docs = [
  {
    fileName: "pm_1.md",
    title: "登录 401",
    summary: "刷新未加锁",
    tags: ["src/auth.ts"],
    kind: "topic" as const,
    read: true,
  },
];

describe("memory refs", () => {
  it("reads the latest snapshot and ignores malformed payloads", () => {
    expect(
      memoryRefsFromEvents([
        event({ docs: [{ fileName: "old.md" }] }),
        event({ docs }, 2),
      ]),
    ).toEqual(docs);
    expect(
      memoryRefsFromEvents([
        { ...event({}), payload: "not json" },
        event({ docs: "nope" }, 2),
      ]),
    ).toEqual([]);
  });

  it("shows the referenced postmortems as a snapshot", () => {
    render(<MemoryRefsCard refs={docs} />);

    expect(screen.getByText("参考复盘")).toBeTruthy();
    expect(screen.getByText("主题记忆")).toBeTruthy();
    expect(screen.getByText("已读取")).toBeTruthy();
    expect(screen.getByText("登录 401")).toBeTruthy();
    expect(screen.getByText("刷新未加锁")).toBeTruthy();
    expect(screen.getByText(/快照/)).toBeTruthy();
    expect(screen.getByText("pm_1.md")).toBeTruthy();
  });

  it("collapses from the header", async () => {
    render(<MemoryRefsCard refs={docs} />);
    await userEvent.click(screen.getByRole("button", { name: /参考复盘/ }));
    expect(screen.queryByText("登录 401")).toBeNull();
  });

  it("renders nothing when the plan read no postmortem", () => {
    const { container } = render(<MemoryRefsCard refs={[]} />);
    expect(container.textContent).toBe("");
  });
});
