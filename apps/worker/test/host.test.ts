import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { createWorkerHost } from "../src/host.ts";

const script = fileURLToPath(new URL("./fixtures/echo-worker.mjs", import.meta.url));

describe("worker host", () => {
  it("starts, answers a call, and stops cleanly", async () => {
    const host = createWorkerHost({ command: process.execPath, args: [script] });
    await host.start();

    expect(await host.call({ ch: "ping" })).toEqual({ pong: true });

    await host.stop();
    expect(host.isRunning()).toBe(false);
  });

  it("rejects calls when the worker exits mid-flight", async () => {
    const host = createWorkerHost({
      command: process.execPath,
      args: [script, "--die"],
      requestTimeoutMs: 2_000,
    });
    await host.start();

    await expect(host.call({ ch: "ping" })).rejects.toThrow(/WORKER_EXITED|WORKER_TIMEOUT/);
    await host.stop();
  });

  it("maps an error reply to a rejected promise", async () => {
    const host = createWorkerHost({ command: process.execPath, args: [script] });
    await host.start();

    await expect(host.call({ ch: "tasks.get", args: { taskId: "x" } })).rejects.toThrow(
      /UNKNOWN_CHANNEL/,
    );
    await host.stop();
  });
});
