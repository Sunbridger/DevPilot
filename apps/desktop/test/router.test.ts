import { describe, it, expect } from "vitest";
import { handleRequest } from "../src/main/ipc/router.ts";

describe("ipc router", () => {
  it("rejects a malformed request before it reaches the worker", async () => {
    let called = false;
    const result = await handleRequest(async () => {
      called = true;
      return null;
    }, { ch: "nope" });

    expect(result).toEqual({ ok: false, error: "INVALID_REQUEST" });
    expect(called).toBe(false);
  });

  it("forwards a valid request and wraps the value", async () => {
    const result = await handleRequest(async (req) => ({ echo: req.ch }), {
      ch: "ping",
    });
    expect(result).toEqual({ ok: true, value: { echo: "ping" } });
  });

  it("turns a worker failure into an error result", async () => {
    const result = await handleRequest(async () => {
      throw new Error("WORKER_EXITED");
    }, { ch: "ping" });

    expect(result).toEqual({ ok: false, error: "Error: WORKER_EXITED" });
  });
});
