import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryRefresher } from "../src/memory-refresh.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("memory refresher", () => {
  it("coalesces repeated updates for one project", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const refresher = createMemoryRefresher({
      delayMs: 50,
      materialize: async (projectId) => {
        calls.push(projectId);
      },
    });

    refresher.schedule("p1");
    refresher.schedule("p1");
    refresher.schedule("p2");
    expect(calls).toEqual([]);

    await vi.advanceTimersByTimeAsync(60);

    expect(calls.sort()).toEqual(["p1", "p2"]);
  });

  it("reports materialize failures instead of leaking a rejection", async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const refresher = createMemoryRefresher({
      delayMs: 10,
      materialize: async () => {
        throw new Error("disk full");
      },
      onError: (error) => errors.push(error),
    });

    refresher.schedule("p1");
    await vi.advanceTimersByTimeAsync(20);

    expect(String(errors[0])).toContain("disk full");
  });
});
