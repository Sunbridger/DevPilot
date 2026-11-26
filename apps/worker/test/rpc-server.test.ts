import { describe, it, expect } from "vitest";
import { createRpcServer } from "../src/rpc.ts";

describe("worker rpc server", () => {
  it("answers a known channel", async () => {
    const lines: string[] = [];
    const handle = createRpcServer(
      { ping: async () => ({ pong: true }) },
      (line) => lines.push(line),
    );

    await handle('{"kind":"call","id":1,"ch":"ping","args":{}}');

    expect(JSON.parse(lines[0])).toEqual({
      kind: "reply",
      id: 1,
      ok: true,
      value: { pong: true },
    });
  });

  it("rejects an unknown channel without throwing", async () => {
    const lines: string[] = [];
    const handle = createRpcServer({}, (line) => lines.push(line));

    await handle('{"kind":"call","id":2,"ch":"nope","args":{}}');

    expect(JSON.parse(lines[0])).toMatchObject({ ok: false, error: "UNKNOWN_CHANNEL" });
  });

  it("turns a handler exception into an error reply", async () => {
    const lines: string[] = [];
    const handle = createRpcServer(
      {
        boom: async () => {
          throw new Error("kaboom");
        },
      },
      (line) => lines.push(line),
    );

    await handle('{"kind":"call","id":3,"ch":"boom","args":{}}');

    expect(JSON.parse(lines[0])).toMatchObject({ ok: false, error: "Error: kaboom" });
  });
});
