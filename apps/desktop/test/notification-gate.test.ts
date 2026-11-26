import { describe, it, expect } from "vitest";
import { createNotificationGate } from "../src/main/notification-gate.ts";

describe("notification gate", () => {
  it("suppresses the same key inside the window", () => {
    const gate = createNotificationGate(60_000);
    expect(gate.shouldNotify("task:t1", 0)).toBe(true);
    expect(gate.shouldNotify("task:t1", 30_000)).toBe(false);
    expect(gate.shouldNotify("task:t1", 60_001)).toBe(true);
  });

  it("tracks keys independently", () => {
    const gate = createNotificationGate(60_000);
    expect(gate.shouldNotify("task:t1", 0)).toBe(true);
    expect(gate.shouldNotify("task:t2", 1)).toBe(true);
  });
});
